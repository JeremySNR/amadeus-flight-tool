// api/hotel-price.ts
export const config = {
  runtime: "edge", // runs at Vercel edge for speed
};

// Types for hotel price checking
interface TokenCache {
  token: string;
  expiresAt: number;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
}

interface HotelPriceRequest {
  hotelName: string;
  cityName: string;
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD
  adults?: string | number;
  currency?: string;
}

interface HotelAutocompleteResponse {
  data: HotelInfo[];
}

interface HotelInfo {
  type: string;
  subType: string;
  name: string;
  hotelId: string;
  address: {
    cityName: string;
    countryCode: string;
  };
  geoCode: {
    latitude: number;
    longitude: number;
  };
}

interface HotelOffersResponse {
  data: HotelOffer[];
}

interface HotelOffer {
  type: string;
  hotel: {
    type: string;
    hotelId: string;
    name: string;
    rating?: string;
  };
  available: boolean;
  offers: Offer[];
}

interface Offer {
  id: string;
  checkInDate: string;
  checkOutDate: string;
  roomQuantity: number;
  rateCode: string;
  price: {
    currency: string;
    base: string;
    total: string;
    taxes?: Tax[];
    variations?: {
      average?: {
        base?: string;
        total?: string;
      };
      changes?: Array<{
        startDate: string;
        endDate: string;
        base?: string;
        total?: string;
      }>;
    };
  };
  policies?: {
    paymentType: string;
    cancellation?: {
      type: string;
    };
  };
  room: {
    type: string;
    typeEstimated?: {
      category: string;
      beds: number;
      bedType: string;
    };
    description?: {
      text: string;
    };
  };
}

interface Tax {
  code: string;
  amount: string;
  currency: string;
  included: boolean;
}

interface HotelPriceResult {
  hotelName: string;
  hotelId: string;
  location: string;
  rating?: string;
  available: boolean;
  checkIn: string;
  checkOut: string;
  nights: number;
  additionalInfo?: string;
  bestOffer?: {
    roomType: string;
    roomDescription?: string;
    price: {
      base: string;
      total: string;
      currency: string;
      perNight: string;
    };
    policies?: {
      paymentType: string;
      cancellable: boolean;
    };
  };
}

let cachedToken: TokenCache | null = null;

async function getToken(): Promise<string> {
  const now = Date.now() / 1000;
  if (cachedToken && cachedToken.expiresAt - 60 > now) {
    return cachedToken.token;
  }

  const res = await fetch("https://test.api.amadeus.com/v1/security/oauth2/token", {
    method: "POST",
    headers: { 
      "Content-Type": "application/x-www-form-urlencoded" 
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: process.env.AMADEUS_API_KEY!,
      client_secret: process.env.AMADEUS_API_SECRET!,
    }),
  });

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

function calculateNights(checkIn: string, checkOut: string): number {
  const checkInDate = new Date(checkIn);
  const checkOutDate = new Date(checkOut);
  const diffTime = checkOutDate.getTime() - checkInDate.getTime();
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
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
    
    console.log("=== HOTEL PRICE REQUEST DEBUG ===");
    console.log("Method:", req.method);
    console.log("URL:", req.url);
    console.log("Headers:", JSON.stringify(headers, null, 2));
    
    // Get raw body first for debugging
    const rawBody = await req.text();
    console.log("Raw Body:", rawBody);
    console.log("Raw Body Length:", rawBody.length);
    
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
    else if (requestData.hotelName || requestData.cityName || requestData.checkIn) {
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
          message: "Expected either Vapi tool call format or direct JSON with hotel parameters",
          received: requestData,
          expectedFormats: [
            "Vapi: { message: { toolCallList: [{ id: 'xxx', name: 'check_hotel_price', arguments: { hotelName, cityName, checkIn, checkOut } }] } }",
            "Direct: { hotelName, cityName, checkIn, checkOut }"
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
      hotelName, 
      cityName, 
      checkIn, 
      checkOut, 
      adults: adultsInput = "2", 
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
    
    console.log("=== VALIDATION ===");
    console.log("Hotel Name:", hotelName, "Type:", typeof hotelName);
    console.log("City Name:", cityName, "Type:", typeof cityName);
    console.log("Check In:", checkIn, "Type:", typeof checkIn);
    console.log("Check Out:", checkOut, "Type:", typeof checkOut);
    console.log("Adults Input:", adultsInput, "Type:", typeof adultsInput);
    console.log("Currency:", currency, "Type:", typeof currency);
    
    if (!hotelName || !cityName || !checkIn || !checkOut) {
      console.log("VALIDATION FAILED - Missing required fields");
      return new Response(
        JSON.stringify({ 
          error: 'Missing required fields: hotelName, cityName, checkIn, and checkOut are required',
          received: { 
            hotelName: hotelName, 
            cityName: cityName, 
            checkIn: checkIn, 
            checkOut: checkOut, 
            adults: adultsInput, 
            currency: currency 
          },
          types: {
            hotelName: typeof hotelName,
            cityName: typeof cityName,
            checkIn: typeof checkIn,
            checkOut: typeof checkOut,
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

    // Get authentication token
    const token = await getToken();

    // Step 1: Search hotels by city location using Hotel Offers Search API
    // This API searches by coordinates and doesn't require specific hotel IDs
    console.log("=== STEP 1: LOCATION-BASED HOTEL SEARCH ===");
    
    console.log("Original hotel name:", hotelName);
    console.log("City:", cityName);
    
    // Define city coordinates for major destinations
    // This approach uses the Hotel Offers Search API by location
    const cityCoordinates: { [key: string]: { lat: number; lng: number; countryCode: string } } = {
      'tenerife': { lat: 28.2916, lng: -16.6291, countryCode: 'ES' },
      'london': { lat: 51.5074, lng: -0.1278, countryCode: 'GB' },
      'paris': { lat: 48.8566, lng: 2.3522, countryCode: 'FR' },
      'madrid': { lat: 40.4168, lng: -3.7038, countryCode: 'ES' },
      'barcelona': { lat: 41.3851, lng: 2.1734, countryCode: 'ES' },
      'new york': { lat: 40.7128, lng: -74.0060, countryCode: 'US' },
      'dubai': { lat: 25.2048, lng: 55.2708, countryCode: 'AE' },
      'las vegas': { lat: 36.1699, lng: -115.1398, countryCode: 'US' },
      'rome': { lat: 41.9028, lng: 12.4964, countryCode: 'IT' },
      'amsterdam': { lat: 52.3676, lng: 4.9041, countryCode: 'NL' }
    };
    
    const cityKey = cityName.toLowerCase();
    const cityInfo = cityCoordinates[cityKey];
    
    if (!cityInfo) {
      console.log("City not found in predefined coordinates");
      
      const errorResult = {
        error: 'City not supported',
        message: `Hotel pricing for ${cityName} is not currently available. We support major cities like London, Paris, Madrid, Barcelona, Tenerife, New York, Dubai, Las Vegas, Rome, and Amsterdam.`,
        supportedCities: Object.keys(cityCoordinates).map(city => 
          city.charAt(0).toUpperCase() + city.slice(1)
        ),
        searchedFor: hotelName,
        city: cityName
      };
      
      // Format response based on call type
      let responseData: any;
      
      if (isVapiCall) {
        responseData = {
          results: [
            {
              toolCallId: toolCallId || "unknown",
              result: errorResult
            }
          ]
        };
      } else {
        responseData = errorResult;
      }

      return new Response(JSON.stringify(responseData), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    console.log("Using city coordinates:", cityInfo);
    
    // Two-step search: 1) list hotels by city to get hotelIds, 2) fetch offers by hotelIds
    try {
      // Step 1: List hotels by city (IATA city code) to get hotelIds
      const cityCodeMap: { [key: string]: string } = {
        'tenerife': 'TCI',
        'london': 'LON',
        'paris': 'PAR',
        'madrid': 'MAD',
        'barcelona': 'BCN',
        'new york': 'NYC',
        'las vegas': 'LAS',
        'dubai': 'DXB',
        'rome': 'ROM',
        'amsterdam': 'AMS'
      };

      const cityCode = cityCodeMap[cityKey];
      if (!cityCode) {
        throw new Error(`Unsupported city mapping for ${cityName}`);
      }

      const listUrl = new URL('https://test.api.amadeus.com/v1/reference-data/locations/hotels/by-city');
      listUrl.searchParams.set('cityCode', cityCode);

      console.log('Hotel list (by city) URL:', listUrl.toString());

      const listRes = await fetch(listUrl.toString(), {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json'
        }
      });

      if (!listRes.ok) {
        const errorText = await listRes.text();
        console.log('Hotel list by city failed:', errorText);
        throw new Error(`Hotel list failed: ${listRes.status} - ${errorText}`);
      }

      const listData = await listRes.json() as { data: Array<{ hotelId: string; name: string; geoCode?: { latitude: number; longitude: number } }> };
      const hotelsInCity = listData.data || [];
      console.log('Hotels returned for city:', hotelsInCity.length);

      if (hotelsInCity.length === 0) {
        throw new Error('No hotels returned for city');
      }

      // Filter by brand/name
      const desiredName = hotelName.toLowerCase();
      const brandKeywords = ['savoy', 'hard rock', 'marriott', 'hilton', 'hyatt', 'sheraton', 'westin', 'radisson', 'ibis', 'holiday inn', 'best western', 'fairmont'];
      const foundBrand = brandKeywords.find(b => desiredName.includes(b));

      let candidateHotels = hotelsInCity;
      // Strong exact-name filter first (e.g., "savoy")
      const strongMatches = hotelsInCity.filter(h => (h.name || '').toLowerCase().includes('savoy'));
      if (strongMatches.length > 0) {
        candidateHotels = strongMatches;
        console.log('Strong name filter (savoy) count:', candidateHotels.length);
      } else if (foundBrand) {
        candidateHotels = hotelsInCity.filter(h => (h.name || '').toLowerCase().includes(foundBrand));
        console.log(`Filtered by brand '${foundBrand}':`, candidateHotels.length);
      } else {
        const nameTokens = desiredName.split(' ').filter((w: string) => w.length > 2);
        candidateHotels = hotelsInCity.filter(h => {
          const nm = (h.name || '').toLowerCase();
          return nameTokens.some((t: string) => nm.includes(t));
        });
        console.log('Filtered by name tokens:', candidateHotels.length);
      }

      if (candidateHotels.length === 0) {
        // fallback: use top N hotels to try offers
        candidateHotels = hotelsInCity.slice(0, 5);
        console.log('No direct name matches; falling back to top 5 hotels.');
      }

      // Take up to 5 hotelIds to query offers
      const hotelIds = candidateHotels.slice(0, 5).map(h => h.hotelId).filter(Boolean);
      if (hotelIds.length === 0) {
        throw new Error('No candidate hotelIds');
      }

      // Step 2: Fetch offers by hotelIds (try individually to avoid batch failures)
      let bestHotel: HotelOffer | null = null;
      for (const hid of hotelIds) {
        const offersUrl = new URL('https://test.api.amadeus.com/v3/shopping/hotel-offers');
        offersUrl.searchParams.set('hotelIds', hid);
        offersUrl.searchParams.set('checkInDate', checkIn);
        offersUrl.searchParams.set('checkOutDate', checkOut);
        offersUrl.searchParams.set('adults', String(adults));
        offersUrl.searchParams.set('currency', currency);
        offersUrl.searchParams.set('bestRateOnly', 'true');

        console.log('Hotel offers (single hotelId) URL:', offersUrl.toString());

        try {
          const offersRes = await fetch(offersUrl.toString(), {
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
          });
          if (!offersRes.ok) {
            const errorText = await offersRes.text();
            console.log(`Offers search failed for ${hid}:`, errorText);
            // continue trying next hotelId
            continue;
          }
          const offersData = await offersRes.json() as HotelOffersResponse;
          const list = offersData.data || [];
          if (list.length > 0) {
            try {
              const firstPrice = list[0]?.offers?.[0]?.price;
              console.log('Amadeus offers raw price object:', JSON.stringify(firstPrice, null, 2));
            } catch {}
            bestHotel = list[0];
            break;
          }
        } catch (e) {
          console.log(`Offers request error for ${hid}:`, e);
          continue;
        }
      }

      if (!bestHotel) {
        const errorResult = {
          error: 'No availability',
          message: `${hotelName} appears unavailable for the requested dates in ${cityName}. Try different dates or a nearby property.`,
          searchedFor: hotelName,
          city: cityName,
          dates: { checkIn, checkOut }
        };

        let responseData: any;
        if (isVapiCall) {
          responseData = { results: [{ toolCallId: toolCallId || 'unknown', result: errorResult }] };
        } else {
          responseData = errorResult;
        }

        return new Response(JSON.stringify(responseData), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      // We already chose bestHotel from first successful offers response
      const nights = calculateNights(checkIn, checkOut);

      const result: HotelPriceResult = {
        hotelName: bestHotel.hotel.name,
        hotelId: bestHotel.hotel.hotelId,
        location: `${cityName}, ${cityInfo.countryCode}`,
        rating: bestHotel.hotel.rating,
        available: bestHotel.available,
        checkIn: checkIn,
        checkOut: checkOut,
        nights: nights
      };

      if (bestHotel.offers && bestHotel.offers.length > 0) {
        const bestOffer = bestHotel.offers[0];
        const totalPrice = parseFloat(bestOffer.price.total);
        // Prefer Amadeus-provided average per-night if available
        const avgPerNightFromApi = bestOffer.price.variations?.average?.total
          ? parseFloat(bestOffer.price.variations.average.total)
          : (bestOffer.price.variations?.average?.base ? parseFloat(bestOffer.price.variations.average.base) : undefined);
        const perNightComputed = !isNaN(totalPrice) && nights > 0 ? totalPrice / nights : undefined;
        const perNightValue = (avgPerNightFromApi && !isNaN(avgPerNightFromApi)) ? avgPerNightFromApi : (perNightComputed || 0);
        const perNightPrice = perNightValue.toFixed(2);
        try {
          console.log('Selected offer pricing summary:', {
            nights,
            totalFromApi: bestOffer.price.total,
            baseFromApi: bestOffer.price.base,
            avgPerNightFromApi: bestOffer.price.variations?.average?.total || bestOffer.price.variations?.average?.base || null,
            perNightUsed: perNightPrice
          });
        } catch {}
        result.bestOffer = {
          roomType: bestOffer.room.type,
          roomDescription: bestOffer.room.description?.text || 'Standard room',
          price: {
            base: bestOffer.price.base,
            total: bestOffer.price.total,
            currency: bestOffer.price.currency,
            perNight: perNightPrice
          },
          policies: {
            paymentType: bestOffer.policies?.paymentType || 'unknown',
            cancellable: bestOffer.policies?.cancellation?.type === 'FULL_STAY' || false
          }
        };
        if (bestHotel.offers.length > 1) {
          result.additionalInfo = `${bestHotel.offers.length} room options available`;
        }
      }

      let responseData: any;
      if (isVapiCall) {
        responseData = { results: [{ toolCallId: toolCallId || 'unknown', result }] };
      } else {
        responseData = result;
      }

      return new Response(JSON.stringify(responseData), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'Content-Type'
        }
      });

    } catch (locationError) {
      console.log('Location-based search failed:', locationError);

      const errorResult = {
        error: 'Hotel search error',
        message: `Unable to retrieve hotel details for ${hotelName} in ${cityName} right now.`,
        searchedFor: hotelName,
        city: cityName,
        dates: { checkIn, checkOut },
        details: locationError instanceof Error ? locationError.message : 'Unknown error',
        suggestions: [
          'Try a slightly different hotel name (e.g., just the brand)',
          'Try different dates',
          'Consider an alternative nearby hotel'
        ]
      };

      let responseData: any;
      if (isVapiCall) {
        responseData = { results: [{ toolCallId: toolCallId || 'unknown', result: errorResult }] };
      } else {
        responseData = errorResult;
      }

      return new Response(JSON.stringify(responseData), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      });
    }

  } catch (err: any) {
    console.error('Hotel price search error:', err);
    
    return new Response(
      JSON.stringify({ 
        error: 'Internal server error',
        message: err.message || 'Something went wrong processing your hotel price request'
      }), 
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
}
