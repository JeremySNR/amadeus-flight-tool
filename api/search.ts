// api/search.ts
export const config = {
  runtime: "edge", // runs at Vercel edge for speed
};

// Types for better TypeScript support
interface TokenCache {
  token: string;
  expiresAt: number;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
}

interface AmadeusFlightResponse {
  data: FlightOffer[];
}

interface FlightOffer {
  price: {
    grandTotal: string;
    currency: string;
  };
  validatingAirlineCodes: string[];
  itineraries: Itinerary[];
}

interface Itinerary {
  duration: string;
  segments: Segment[];
}

interface Segment {
  departure: {
    at: string;
  };
  arrival: {
    at: string;
  };
}

interface FlightSearchRequest {
  origin: string;
  destination: string;
  departureDate: string;
  returnDate?: string;
  adults?: string | number; // Vapi sends strings, but we also support numbers
  currency?: string;
}

interface FlightSegment {
  dep: string;
  arr: string;
  duration: string;
  stops: number;
}

interface FlightResult {
  airline: string;
  price: string;
  currency: string;
  outbound: FlightSegment;
  inbound: FlightSegment | null;
}

let cachedToken: TokenCache | null = null;

const OVERALL_TIMEOUT_MS = 24000; // slightly larger but under Vercel's ~25s initial response requirement
const DEFAULT_FETCH_TIMEOUT_MS = 9000; // per-request cap (a bit higher to reduce premature aborts)

function msUntil(deadlineMs: number): number {
  return Math.max(0, deadlineMs - Date.now());
}

async function timedFetch(url: string, options: RequestInit, timeoutMs: number, label: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  const startedAt = Date.now();
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const dur = Date.now() - startedAt;
    console.log(`${label} completed in ${dur}ms (status ${res.status})`);
    return res;
  } catch (err: any) {
    const dur = Date.now() - startedAt;
    if (err?.name === 'AbortError') {
      console.log(`${label} aborted after ${dur}ms`);
    } else {
      console.log(`${label} failed after ${dur}ms:`, err?.message || err);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function getToken(timeoutMs?: number): Promise<string> {
  const now = Date.now() / 1000;
  if (cachedToken && cachedToken.expiresAt - 60 > now) {
    return cachedToken.token;
  }

  const res = await timedFetch("https://test.api.amadeus.com/v1/security/oauth2/token", {
    method: "POST",
    headers: { 
      "Content-Type": "application/x-www-form-urlencoded" 
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: process.env.AMADEUS_API_KEY!,
      client_secret: process.env.AMADEUS_API_SECRET!,
    }),
  }, timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS, 'Token request');

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Token authentication failed: ${res.status} - ${errorText}`);
  }

  const data = await res.json() as TokenResponse;

  cachedToken = {
    token: data.access_token,
    expiresAt: Math.floor(Date.now() / 1000) + data.expires_in,
  };

  return cachedToken.token;
}

export default async function handler(req: Request): Promise<Response> {
  // Only allow POST requests
  if (req.method !== 'POST') {
    return new Response(
      JSON.stringify({ error: 'Method not allowed. Use POST.' }), 
      {
        status: 405,
        headers: { 
          'Content-Type': 'application/json',
          'Allow': 'POST'
        },
      }
    );
  }

  try {
    // Debug logging - capture all request details
    const headers: Record<string, string> = {};
    req.headers.forEach((value, key) => {
      headers[key] = value;
    });
    
    console.log("=== REQUEST DEBUG ===");
    console.log("Method:", req.method);
    console.log("URL:", req.url);
    console.log("Headers:", JSON.stringify(headers, null, 2));
    
    // Get raw body first for debugging
    const rawBody = await req.text();
    console.log("Raw Body:", rawBody);
    console.log("Raw Body Length:", rawBody.length);
    console.log("Raw Body Type:", typeof rawBody);
    
    // Try to parse JSON
    let requestData: any = {};
    try {
      if (rawBody.trim() === '') {
        console.log("ERROR: Empty body received");
        return new Response(
          JSON.stringify({ 
            error: "Empty request body",
            debug: "No body data received",
            headers: headers
          }), 
          {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      
      requestData = JSON.parse(rawBody);
      console.log("Parsed JSON:", JSON.stringify(requestData, null, 2));
    } catch (jsonError: any) {
      console.log("JSON Parse Error:", jsonError.message);
      return new Response(
        JSON.stringify({ 
          error: "Invalid JSON body",
          message: jsonError.message,
          rawBody: rawBody,
          headers: headers
        }), 
        {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
    
    // Handle both Vapi wrapped format and direct JSON calls
    let args: any = {};
    let isVapiCall = false;
    let toolCallId: string | undefined;
    let functionName: string | undefined;
    
    // Check if this is a Vapi tool call (wrapped format)
    if (requestData?.message?.toolCallList?.[0]?.arguments) {
      console.log("=== VAPI FORMAT DETECTED ===");
      isVapiCall = true;
      const toolCall = requestData.message.toolCallList[0];
      args = toolCall.arguments;
      toolCallId = toolCall.id;
      functionName = toolCall.name;
      console.log("Unwrapped arguments:", JSON.stringify(args, null, 2));
      console.log("Tool call ID:", toolCallId);
      console.log("Function name:", functionName);
    }
    // Also check the old format for backward compatibility during transition
    else if (requestData?.message?.toolCalls?.[0]?.function?.arguments) {
      console.log("=== VAPI FORMAT DETECTED (OLD) ===");
      isVapiCall = true;
      const toolCall = requestData.message.toolCalls[0];
      args = toolCall.function.arguments;
      toolCallId = toolCall.id;
      functionName = toolCall.function.name;
      console.log("Unwrapped arguments:", JSON.stringify(args, null, 2));
      console.log("Tool call ID:", toolCallId);
      console.log("Function name:", functionName);
    } 
    // Check if this is a direct JSON call (backward compatibility)
    else if (requestData.origin || requestData.destination || requestData.departureDate) {
      console.log("=== DIRECT FORMAT DETECTED ===");
      isVapiCall = false;
      args = requestData;
      console.log("Direct arguments:", JSON.stringify(args, null, 2));
    } 
    // Neither format recognized
    else {
      console.log("=== UNKNOWN FORMAT ===");
      console.log("Request data:", JSON.stringify(requestData, null, 2));
      return new Response(
        JSON.stringify({ 
          error: "Invalid request format",
          message: "Expected either Vapi tool call format or direct JSON with flight parameters",
          received: requestData,
          expectedFormats: [
            "Vapi: { message: { toolCallList: [{ id: 'xxx', name: 'get_flight_prices', arguments: { origin, destination, departureDate } }] } }",
            "Direct: { origin, destination, departureDate }"
          ]
        }), 
        {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
    
    // Extract parameters from args
    const { 
      origin, 
      destination, 
      departureDate, 
      returnDate, 
      adults: adultsInput = "1", 
      currency = "GBP" 
    } = args;
    
    // Parse adults from string to number (Vapi sends strings)
    const adults = typeof adultsInput === 'string' ? parseInt(adultsInput, 10) : adultsInput;
    
    // Validate adults is a valid number
    if (isNaN(adults) || adults < 1 || adults > 9) {
      return new Response(
        JSON.stringify({ 
          error: 'Invalid number of adults. Must be between 1 and 9.' 
        }), 
        {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
    
    // Normalize dates to future if user provided past dates (keeps user intent but makes them bookable)
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const parseIso = (s: string): Date => new Date(s);
    const formatIso = (d: Date): string => d.toISOString().slice(0, 10);
    const sameMonthDayNextOrThisYear = (base: Date, targetMonth: number, targetDay: number): Date => {
      const y = base.getFullYear();
      const candidate = new Date(Date.UTC(y, targetMonth - 1, targetDay));
      if (candidate < today) {
        return new Date(Date.UTC(y + 1, targetMonth - 1, targetDay));
      }
      return candidate;
    };

    const dep = parseIso(departureDate);
    if (isNaN(dep.getTime())) {
      return new Response(
        JSON.stringify({ error: 'Invalid departureDate format. Use YYYY-MM-DD.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    let effectiveDepartureDate = departureDate;
    let effectiveReturnDate = returnDate;

    if (dep < today) {
      const [depY, depM, depD] = departureDate.split('-').map((n: string) => parseInt(n, 10));
      const normalizedDep = sameMonthDayNextOrThisYear(today, depM, depD);
      effectiveDepartureDate = formatIso(normalizedDep);
      console.log('Normalized past departureDate ->', effectiveDepartureDate);

      if (returnDate) {
        const ret = parseIso(returnDate);
        if (!isNaN(ret.getTime())) {
          const nights = Math.max(1, Math.ceil((ret.getTime() - dep.getTime()) / (1000 * 60 * 60 * 24)));
          const normalizedRet = new Date(normalizedDep);
          normalizedRet.setUTCDate(normalizedRet.getUTCDate() + nights);
          effectiveReturnDate = formatIso(normalizedRet);
          console.log('Shifted returnDate to preserve nights ->', effectiveReturnDate);
        }
      }
    } else if (returnDate) {
      const ret = parseIso(returnDate);
      if (isNaN(ret.getTime())) {
        return new Response(
          JSON.stringify({ error: 'Invalid returnDate format. Use YYYY-MM-DD.' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (ret <= dep) {
        const nights = 7; // default a week if invalid ordering
        const fixedRet = new Date(dep);
        fixedRet.setUTCDate(fixedRet.getUTCDate() + nights);
        effectiveReturnDate = formatIso(fixedRet);
        console.log('Adjusted returnDate after departure by default 7 nights ->', effectiveReturnDate);
      }
    }
    
    console.log("=== VALIDATION ===");
    console.log("Origin:", origin, "Type:", typeof origin);
    console.log("Destination:", destination, "Type:", typeof destination);
    console.log("Departure Date:", departureDate, "Type:", typeof departureDate);
    console.log("Return Date:", returnDate, "Type:", typeof returnDate);
    console.log("Adults Input:", adultsInput, "Type:", typeof adultsInput);
    console.log("Currency:", currency, "Type:", typeof currency);
    
    if (!origin || !destination || !departureDate) {
      console.log("VALIDATION FAILED - Missing required fields");
      return new Response(
        JSON.stringify({ 
          error: 'Missing required fields: origin, destination, and departureDate are required',
          received: { 
            origin: origin, 
            destination: destination, 
            departureDate: departureDate, 
            returnDate: returnDate, 
            adults: adultsInput, 
            currency: currency 
          },
          types: {
            origin: typeof origin,
            destination: typeof destination,
            departureDate: typeof departureDate,
            returnDate: typeof returnDate,
            adults: typeof adultsInput,
            currency: typeof currency
          },
          rawRequestData: requestData,
          debug: 'Check that your request includes all required fields as strings'
        }), 
        {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
    
    console.log("VALIDATION PASSED - All required fields present");

    // Establish overall deadline
    const startTime = Date.now();
    const deadline = startTime + OVERALL_TIMEOUT_MS;

    // Get authentication token (with timeout)
    const token = await getToken(Math.min(DEFAULT_FETCH_TIMEOUT_MS, msUntil(deadline) - 1000));

    if (msUntil(deadline) <= 1500) {
      const msg = { error: 'Timeout', message: 'Flight search timed out before starting search. Please try again.' };
      const payload = isVapiCall ? { results: [{ toolCallId: toolCallId || 'unknown', result: msg }] } : msg;
      return new Response(JSON.stringify(payload), { status: 504, headers: { 'Content-Type': 'application/json' } });
    }

    // Build Amadeus API request URL
    const url = new URL("https://test.api.amadeus.com/v2/shopping/flight-offers");
    url.searchParams.set("originLocationCode", origin);
    url.searchParams.set("destinationLocationCode", destination);
    url.searchParams.set("departureDate", effectiveDepartureDate);
    if (effectiveReturnDate) url.searchParams.set("returnDate", effectiveReturnDate);
    url.searchParams.set("adults", String(adults));
    url.searchParams.set("currencyCode", currency);
    url.searchParams.set("max", "1"); // Smallest payload for speed
    url.searchParams.set("nonStop", "true"); // Direct flights only per Amadeus docs
    console.log('Amadeus URL:', url.toString());

    // Make request to Amadeus API
    const primaryTimeout = Math.min(DEFAULT_FETCH_TIMEOUT_MS, Math.max(1000, msUntil(deadline) - 3000));
    let flightData: AmadeusFlightResponse | null = null;
    try {
      const flightRes = await timedFetch(
        url.toString(),
        {
          headers: { 
            Authorization: `Bearer ${token}`,
            Accept: 'application/json'
          },
        },
        primaryTimeout,
        'Flight search (primary)'
      );
      if (flightRes.ok) {
        flightData = await flightRes.json() as AmadeusFlightResponse;
      } else {
        const errorText = await flightRes.text();
        console.log('Primary search non-OK, will try fallbacks:', flightRes.status, errorText);
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        console.log('Primary search timed out; moving to fallbacks');
      } else {
        console.log('Primary search failed; moving to fallbacks:', e?.message || e);
      }
    }

    // Helper to fetch with modified params
    const fetchWithParams = async (params: Record<string, string>, label = 'Flight search (fallback)'): Promise<AmadeusFlightResponse | null> => {
      const u = new URL("https://test.api.amadeus.com/v2/shopping/flight-offers");
      for (const [k, v] of Object.entries(params)) {
        if (v) u.searchParams.set(k, v);
      }
      const perAttemptTimeout = Math.min(DEFAULT_FETCH_TIMEOUT_MS, Math.max(1000, msUntil(deadline) - 1500));
      if (perAttemptTimeout <= 0) return null;
      const res = await timedFetch(u.toString(), {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      }, perAttemptTimeout, label);
      if (!res.ok) return null;
      const data = await res.json() as AmadeusFlightResponse;
      return data?.data && data.data.length > 0 ? data : null;
    };

    // If no results, try sensible fallbacks (sandbox often lacks full coverage for far-out dates)
    let bestData: AmadeusFlightResponse | null = (flightData?.data?.length ? flightData : null);
    if (!bestData) {
      console.log("No results; trying fallbacks...");

      const londonAirports = new Set(["LHR","LGW","LTN","STN","LCY","SEN"]);
      const tenerifeAirports = new Set(["TFS","TFN"]);
      const originCity = londonAirports.has(origin) ? "LON" : origin;
      const destCity = tenerifeAirports.has(destination) ? "TCI" : destination;

      const baseParams: Record<string, string> = {
        originLocationCode: origin,
        destinationLocationCode: destination,
        departureDate: effectiveDepartureDate,
        adults: String(adults),
        currencyCode: currency,
        max: "1",
        nonStop: "true"
      };
      if (effectiveReturnDate) baseParams["returnDate"] = effectiveReturnDate;

      // Build fallback candidates (small payloads first). We'll fire a small batch in parallel.
      const attempts: Array<{ params: Record<string, string>; label: string }> = [
        { params: baseParams, label: 'Fallback base' },
        { params: { ...baseParams, originLocationCode: originCity }, label: 'Fallback originCity' },
        { params: { ...baseParams, destinationLocationCode: destCity }, label: 'Fallback destCity' },
        { params: { ...baseParams, originLocationCode: originCity, destinationLocationCode: destCity }, label: 'Fallback originCity+destCity' },
        // final attempt: one-way search (still minimal max)
        { params: { originLocationCode: originCity, destinationLocationCode: destCity, departureDate: effectiveDepartureDate, adults: String(adults), currencyCode: currency, max: "1", nonStop: "true" }, label: 'Fallback one-way' },
      ];

      // Fire first 3 attempts in parallel for speed; then, if still nothing and time remains, fire remaining.
      const runBatch = async (batch: Array<{ params: Record<string, string>; label: string }>): Promise<AmadeusFlightResponse | null> => {
        const promises = batch.map(({ params, label }) => (async () => {
          const res = await fetchWithParams(params, label);
          if (!res) throw new Error('no-results');
          return res;
        })());
        try { return await Promise.any(promises); } catch { return null; }
      };

      // Batch 1
      if (msUntil(deadline) > 1500) {
        console.log('Running fallback batch 1 (parallel)');
        bestData = await runBatch(attempts.slice(0, 3));
      }

      // Batch 2 if needed
      if (!bestData && msUntil(deadline) > 1500) {
        console.log('Running fallback batch 2 (parallel)');
        bestData = await runBatch(attempts.slice(3));
      }
    }

    if (!bestData) {
      const timedOut = msUntil(deadline) <= 0;
      const msg = timedOut
        ? { error: 'Timeout', message: 'No direct flights returned within the time budget. Try different dates or airports.' }
        : { error: 'No flights found', message: 'No direct flights found. Try different dates or airports.' };
      const payload = isVapiCall ? { results: [{ toolCallId: toolCallId || 'unknown', result: msg }] } : msg;
      return new Response(JSON.stringify(payload), { status: timedOut ? 504 : 404, headers: { 'Content-Type': 'application/json' } });
    }

    const offer = bestData.data[0];
    const outbound = offer?.itineraries?.[0];
    const inbound = offer?.itineraries?.[1];

    // Format the response for Vapi
    const result: FlightResult = {
      airline: offer?.validatingAirlineCodes?.[0] || 'Unknown',
      price: offer?.price?.grandTotal || '0',
      currency: offer?.price?.currency || currency,
      outbound: {
        dep: outbound?.segments?.[0]?.departure?.at || '',
        arr: outbound?.segments?.slice(-1)[0]?.arrival?.at || '',
        duration: outbound?.duration || '',
        stops: (outbound?.segments?.length || 1) - 1,
      },
      inbound: inbound
        ? {
            dep: inbound.segments?.[0]?.departure?.at || '',
            arr: inbound.segments?.slice(-1)[0]?.arrival?.at || '',
            duration: inbound.duration || '',
            stops: (inbound.segments?.length || 1) - 1,
          }
        : null,
    };

    // Format response based on call type
    let responseData: any;
    
    if (isVapiCall) {
      // Vapi expects results array format
      console.log("=== FORMATTING VAPI RESPONSE ===");
      responseData = {
        results: [
          {
            toolCallId: toolCallId || "unknown",
            result: result
          }
        ]
      };
      console.log("Vapi response:", JSON.stringify(responseData, null, 2));
    } else {
      // Direct calls get clean JSON
      console.log("=== FORMATTING DIRECT RESPONSE ===");
      responseData = result;
      console.log("Direct response:", JSON.stringify(responseData, null, 2));
    }

    return new Response(JSON.stringify(responseData), {
      status: 200,
      headers: { 
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'Content-Type'
      },
    });

  } catch (err: any) {
    console.error('Flight search error:', err);
    
    return new Response(
      JSON.stringify({ 
        error: 'Internal server error',
        message: err.message || 'Something went wrong processing your request'
      }), 
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
}
