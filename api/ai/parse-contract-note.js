import { getAuthenticatedUser, checkRateLimit, getClientIp } from '../_auth.js';
import { matchFillsToTrades, enrichMatchedTrades } from '../_charges.js';

const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024; // 4MB limit (below Vercel 4.5MB body cap)

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // 1. Require Authenticated Session (derive user identity and protect Gemini quota)
  const sessionUser = await getAuthenticatedUser(req);
  if (!sessionUser || !sessionUser.userId) {
    return res.status(401).json({ error: 'Authentication required. Please sign in to parse contract notes.' });
  }

  // 2. Cap Request Size
  const contentLength = parseInt(req.headers['content-length'] || '0', 10);
  if (contentLength > MAX_PAYLOAD_BYTES) {
    return res.status(413).json({ error: 'Payload too large. Maximum file upload size is 4 MB (max 4 MB PDF).' });
  }

  try {
    const { fileBase64, mimeType = 'application/pdf', apiKey: userApiKey } = req.body || {};

    if (!fileBase64) {
      return res.status(400).json({ error: 'Please upload a PDF contract note or tradebook file.' });
    }

    // 3. Per-user and per-IP rate limiting to protect serverless compute & shared Gemini quota
    const clientIp = getClientIp(req);
    const userRateCheck = await checkRateLimit(`ai_parse_user_${sessionUser.userId}`, 10, 60 * 60 * 1000);
    if (userRateCheck.unavailable) {
      return res.status(503).json({
        error: 'AI parsing service temporarily unavailable. Please try again shortly.',
        retryAfter: userRateCheck.retryAfter,
      });
    }
    if (!userRateCheck.allowed) {
      return res.status(429).json({
        error: `AI contract note limit reached. Please wait ${userRateCheck.retryAfter} seconds or use Excel/CSV import.`,
        retryAfter: userRateCheck.retryAfter,
      });
    }

    const ipRateCheck = await checkRateLimit(`ai_parse_ip_${clientIp}`, 20, 60 * 60 * 1000);
    if (ipRateCheck.unavailable) {
      return res.status(503).json({
        error: 'AI parsing service temporarily unavailable. Please try again shortly.',
        retryAfter: ipRateCheck.retryAfter,
      });
    }
    if (!ipRateCheck.allowed) {
      return res.status(429).json({
        error: `Too many AI parsing requests from this network. Please wait ${ipRateCheck.retryAfter} seconds or use Excel/CSV import.`,
        retryAfter: ipRateCheck.retryAfter,
      });
    }

    const trimmedUserKey = typeof userApiKey === 'string' ? userApiKey.trim() : '';
    if (!trimmedUserKey && process.env.GEMINI_API_KEY) {
      const serverKeyUserCheck = await checkRateLimit(
        `ai_server_key_user_${sessionUser.userId}`,
        5,
        24 * 60 * 60 * 1000
      );
      if (serverKeyUserCheck.unavailable) {
        return res.status(503).json({
          error: 'AI parsing service temporarily unavailable. Please try again shortly.',
          retryAfter: serverKeyUserCheck.retryAfter,
        });
      }
      if (!serverKeyUserCheck.allowed) {
        return res.status(429).json({
          error: 'Daily free AI quota reached for your account. Please enter your own free Gemini API key from Google AI Studio (aistudio.google.com) or import Excel/CSV directly.',
          needsApiKey: true,
          retryAfter: serverKeyUserCheck.retryAfter,
        });
      }

      const serverKeyIpCheck = await checkRateLimit(
        `ai_server_key_ip_${clientIp}`,
        10,
        24 * 60 * 60 * 1000
      );
      if (serverKeyIpCheck.unavailable) {
        return res.status(503).json({
          error: 'AI parsing service temporarily unavailable. Please try again shortly.',
          retryAfter: serverKeyIpCheck.retryAfter,
        });
      }
      if (!serverKeyIpCheck.allowed) {
        return res.status(429).json({
          error: 'Daily free AI quota reached for this network. Please enter your own free Gemini API key from Google AI Studio (aistudio.google.com) or import Excel/CSV directly.',
          needsApiKey: true,
          retryAfter: serverKeyIpCheck.retryAfter,
        });
      }
    }

    const apiKey = trimmedUserKey || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(400).json({
        error: 'Missing Gemini API Key. Please provide a free Gemini API key from Google AI Studio (aistudio.google.com) or configure GEMINI_API_KEY in Vercel. For Excel and CSV tradebooks, no API key is required.',
        needsApiKey: true,
      });
    }

    if (apiKey && !apiKey.startsWith('AIzaSy')) {
      return res.status(400).json({
        error: "Invalid Gemini API key. Google Gemini API keys from Google AI Studio (aistudio.google.com) start with 'AIzaSy...'.",
        needsApiKey: true,
      });
    }

    // 3. Raw Fills Prompt: Ask Gemini to extract raw executed fills only without doing arithmetic
    const systemPrompt = `You are an expert Indian Stock & Derivatives (NSE/BSE) contract note and tradebook data extractor.
Your task is to analyze the uploaded broker Contract Note / Trade Confirmation / Tradebook document (Zerodha, Groww, Angel One, Dhan, Upstox, Kotak Neo, Shoonya, ICICI Direct, HDFC Sky, Fyers, etc.).

Do NOT calculate charges, taxes, gross P&L, or net P&L arithmetic. Extract the exact executed trade fills from the document:
1. "broker": Name of the detected broker (e.g. "Zerodha", "Groww", "Angel One", "Dhan", etc.) or "Broker Contract Note".
2. "contractNoteNo": Contract note or settlement number if visible, otherwise null.
3. "tradeDate": Execution date in YYYY-MM-DD format.
4. "fills": Array of executed trade fills with:
   - "symbol": Full trading symbol (e.g. "NIFTY 24500 CE", "BANKNIFTY 52000 PE", "RELIANCE", "TCS").
   - "underlying": Underlying index/stock ("NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "RELIANCE", etc.).
   - "segment": "Options", "Futures", or "Equity".
   - "exchange": "NSE" or "BSE".
   - "side": "BUY" or "SELL".
   - "quantity": Traded quantity (positive integer).
   - "price": Execution price per unit (number).
   - "tradeTime": Execution time (e.g. "09:35:12" or "09:35") if visible, otherwise null.
   - "tradeDate": Trade date (YYYY-MM-DD) if available.
   - "optionType": "CE" for Call, "PE" for Put, or null for Equity/Futures.
   - "strikePrice": Strike price number (e.g. 24500), or null for Equity/Futures.
   - "expiryDate": Option/Future expiry date (YYYY-MM-DD) if available.

IMPORTANT:
- Output MUST be a strict JSON object with this exact structure:
{
  "broker": "string",
  "contractNoteNo": "string or null",
  "tradeDate": "YYYY-MM-DD",
  "fills": [
    {
      "symbol": "string",
      "underlying": "string",
      "segment": "Options",
      "exchange": "NSE",
      "side": "BUY",
      "quantity": 25,
      "price": 105.5,
      "tradeTime": "09:35",
      "tradeDate": "2026-11-28",
      "optionType": "CE",
      "strikePrice": 24500,
      "expiryDate": "2026-12-04"
    }
  ],
  "trades": []
}
- If the document is already presented as closed round-trip trades with both buy and sell legs, you may also output:
  "trades": [
    {
      "symbol": "string",
      "underlying": "string",
      "segment": "Options",
      "exchange": "NSE",
      "direction": "Long",
      "optionType": "CE",
      "strikePrice": 24500,
      "expiryDate": "YYYY-MM-DD",
      "quantity": 25,
      "entryPrice": 105.5,
      "exitPrice": 125.0,
      "entryTime": "09:35",
      "exitTime": "10:15",
      "date": "YYYY-MM-DD"
    }
  ]
- Return ONLY valid JSON, without any markdown formatting or commentary.`;

    const cleanBase64 = fileBase64.replace(/^data:[^;]+;base64,/, '');

    const parts = [];
    if (mimeType === 'application/pdf') {
      parts.push({
        inline_data: {
          mime_type: 'application/pdf',
          data: cleanBase64,
        },
      });
    } else {
      const textContent = Buffer.from(cleanBase64, 'base64').toString('utf-8');
      parts.push({
        text: `Broker Tradebook / P&L Export Data (CSV):\n\`\`\`csv\n${textContent}\n\`\`\``,
      });
    }
    parts.push({
      text: systemPrompt,
    });

    const requestPayload = {
      contents: [
        {
          parts,
        },
      ],
      generationConfig: {
        response_mime_type: 'application/json',
        temperature: 0.1,
      },
    };

    // 4. Modern Supported Model List (removed discontinued gemini-1.5-* models)
    const candidateModels = [
      'gemini-2.5-flash',
      'gemini-2.0-flash',
      'gemini-2.0-flash-lite',
    ];

    let response = null;
    let lastErrMessage = '';

    for (const model of candidateModels) {
      try {
        // 5. Send API key in 'x-goog-api-key' header (NEVER leak in URL query parameter)
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        const respAttempt = await fetch(geminiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(requestPayload),
        });

        if (respAttempt.ok) {
          response = respAttempt;
          break;
        }

        const errText = await respAttempt.text();
        let parsedMsg = errText;
        try {
          const errJson = JSON.parse(errText);
          parsedMsg = errJson.error?.message || errText;
        } catch (e) {}

        lastErrMessage = parsedMsg;

        if (
          respAttempt.status === 404 ||
          parsedMsg.includes('no longer available') ||
          parsedMsg.includes('not found') ||
          parsedMsg.includes('unsupported')
        ) {
          continue;
        } else {
          response = respAttempt;
          break;
        }
      } catch (err) {
        lastErrMessage = err.message;
      }
    }

    if (!response || !response.ok) {
      if (lastErrMessage.includes('API_KEY_INVALID') || lastErrMessage.includes('API key not valid')) {
        return res.status(400).json({
          error: 'The provided Gemini API key is invalid. Please verify your key from Google AI Studio (aistudio.google.com).',
          needsApiKey: true,
        });
      }

      return res.status(response?.status || 500).json({
        error: `Gemini API error: ${lastErrMessage || 'Failed to call Gemini model.'}`,
      });
    }

    const data = await response.json();
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!rawText) {
      return res.status(500).json({ error: 'AI did not return any trade data from this file.' });
    }

    let parsedResult;
    try {
      parsedResult = JSON.parse(rawText);
    } catch (e) {
      const cleaned = rawText.replace(/```json/g, '').replace(/```/g, '').trim();
      parsedResult = JSON.parse(cleaned);
    }

    const defaultDate = parsedResult.tradeDate || new Date().toISOString().slice(0, 10);

    // 6. Compute exact P&L and charges using calculateIndianCharges() (No LLM math)
    let processedTrades = [];
    if (Array.isArray(parsedResult.fills) && parsedResult.fills.length > 0) {
      processedTrades = matchFillsToTrades(parsedResult.fills, defaultDate);
    } else if (Array.isArray(parsedResult.trades) && parsedResult.trades.length > 0) {
      processedTrades = enrichMatchedTrades(parsedResult.trades, defaultDate);
    }

    const totalCalculatedCharges = Number(
      processedTrades.reduce((acc, t) => acc + (t.charges || 0), 0).toFixed(2)
    );

    return res.status(200).json({
      success: true,
      broker: parsedResult.broker || 'Contract Note',
      tradeDate: defaultDate,
      totalCharges: totalCalculatedCharges,
      trades: processedTrades,
    });
  } catch (err) {
    console.error('Contract note parse error:', err);
    return res.status(500).json({ error: err.message || 'Failed to parse contract note file' });
  }
}
