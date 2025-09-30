# Amadeus Flight Tool for Vapi

A serverless API wrapper for Amadeus Flight Search API, designed to be called by Vapi voice assistants.

## 🚀 Quick Start

### Prerequisites

- [Node.js](https://nodejs.org/) (v18+ recommended)
- [Vercel CLI](https://vercel.com/download) (`npm i -g vercel`)
- [Amadeus API credentials](https://developers.amadeus.com/)

### 1. Clone & Setup

```bash
git clone <your-repo-url>
cd amadeus-flight-tool
npm install
```

### 2. Configure Environment Variables

Copy the example environment file:
```bash
cp .env.example .env
```

Edit `.env` and add your Amadeus API credentials:
```env
AMADEUS_API_KEY=your_api_key_here
AMADEUS_API_SECRET=your_api_secret_here
```

### 3. Deploy to Vercel

```bash
vercel
```

Follow the prompts to:
- Link to your Vercel account
- Choose a project name
- Deploy the project

### 4. Add Environment Variables in Vercel

1. Go to your project in the [Vercel Dashboard](https://vercel.com/dashboard)
2. Navigate to **Settings** → **Environment Variables**
3. Add:
   - `AMADEUS_API_KEY` = your Amadeus API key
   - `AMADEUS_API_SECRET` = your Amadeus API secret
4. Redeploy the project

## 📡 API Endpoint

Your API will be available at:
```
https://your-project-name.vercel.app/api/search
```

### Request Format

**POST** `/api/search`

```json
{
  "origin": "MAN",
  "destination": "MCO", 
  "departureDate": "2026-07-06",
  "returnDate": "2026-07-16",
  "adults": 1,
  "currency": "GBP"
}
```

#### Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `origin` | string | ✅ | IATA airport code (e.g., "LHR", "JFK") |
| `destination` | string | ✅ | IATA airport code (e.g., "MCO", "LAX") |
| `departureDate` | string | ✅ | Date in YYYY-MM-DD format |
| `returnDate` | string | ❌ | Return date in YYYY-MM-DD format (omit for one-way) |
| `adults` | number | ❌ | Number of adult passengers (default: 1) |
| `currency` | string | ❌ | Currency code (default: "GBP") |

### Response Format

```json
{
  "airline": "AC",
  "price": "591.27",
  "currency": "GBP",
  "outbound": {
    "dep": "2026-07-06T11:50:00",
    "arr": "2026-07-06T19:20:00",
    "duration": "PT7H30M",
    "stops": 0
  },
  "inbound": {
    "dep": "2026-07-16T20:25:00", 
    "arr": "2026-07-18T10:00:00",
    "duration": "PT13H35M",
    "stops": 1
  }
}
```

### Error Responses

```json
{
  "error": "Missing required fields: origin, destination, and departureDate are required"
}
```

```json
{
  "error": "No flights found for the specified criteria",
  "message": "Try different dates or destinations"
}
```

## 🎤 Vapi Integration

### Tool Configuration

In your Vapi assistant, add this tool:

```json
{
  "type": "function",
  "function": {
    "name": "get_flight_prices",
    "description": "Search for flight prices between two airports",
    "parameters": {
      "type": "object",
      "properties": {
        "origin": {
          "type": "string",
          "description": "Origin airport IATA code (e.g., LHR, JFK)"
        },
        "destination": {
          "type": "string", 
          "description": "Destination airport IATA code (e.g., MCO, LAX)"
        },
        "departureDate": {
          "type": "string",
          "description": "Departure date in YYYY-MM-DD format"
        },
        "returnDate": {
          "type": "string",
          "description": "Return date in YYYY-MM-DD format (optional, omit for one-way flights)"
        },
        "adults": {
          "type": "integer",
          "description": "Number of adult passengers (default: 1)"
        },
        "currency": {
          "type": "string", 
          "description": "Currency code (default: GBP)"
        }
      },
      "required": ["origin", "destination", "departureDate"]
    }
  },
  "server": {
    "url": "https://your-project-name.vercel.app/api/search"
  }
}
```

### Sample Conversation

**User**: "Find me flights from Manchester to Orlando departing July 6th, returning July 16th"

**Assistant**: *Calls get_flight_prices with:*
```json
{
  "origin": "MAN",
  "destination": "MCO", 
  "departureDate": "2026-07-06",
  "returnDate": "2026-07-16"
}
```

**Response**: "I found flights with Air Canada for £591.27. The outbound flight departs Manchester at 11:50 AM and arrives in Orlando at 7:20 PM the same day. Your return flight departs Orlando on July 16th at 8:25 PM and arrives back in Manchester on July 18th at 10:00 AM, with one stop."

## 🧪 Testing

### Local Testing

```bash
# Install dependencies
npm install

# Start local development server
vercel dev
```

Test the endpoint locally:
```bash
curl -X POST "http://localhost:3000/api/search" \
  -H "Content-Type: application/json" \
  -d '{
    "origin": "MAN",
    "destination": "MCO",
    "departureDate": "2026-07-06", 
    "returnDate": "2026-07-16"
  }'
```

### Production Testing

```bash
curl -X POST "https://your-project-name.vercel.app/api/search" \
  -H "Content-Type: application/json" \
  -d '{
    "origin": "LHR",
    "destination": "JFK",
    "departureDate": "2026-08-15"
  }'
```

## 🔧 Configuration

### Amadeus Environment

By default, this uses Amadeus **Test API**. To use the production API:

1. Change the API endpoint in `api/search.ts`:
   ```ts
   // Change from:
   "https://test.api.amadeus.com/v1/security/oauth2/token"
   // To:
   "https://api.amadeus.com/v1/security/oauth2/token"
   ```

2. Update the flight search endpoint:
   ```ts
   // Change from:
   "https://test.api.amadeus.com/v2/shopping/flight-offers"
   // To: 
   "https://api.amadeus.com/v2/shopping/flight-offers"
   ```

### Custom Regions

Edit `vercel.json` to deploy to different regions:
```json
{
  "regions": ["lhr1", "iad1", "sfo1"]
}
```

## 📝 Common Airport Codes

| Code | Airport |
|------|---------|
| LHR | London Heathrow |
| LGW | London Gatwick |
| MAN | Manchester |
| JFK | New York JFK |
| LAX | Los Angeles |
| MCO | Orlando |
| MIA | Miami |
| CDG | Paris Charles de Gaulle |
| FRA | Frankfurt |
| AMS | Amsterdam |

## 🐛 Troubleshooting

### "Token authentication failed"
- Check your `AMADEUS_API_KEY` and `AMADEUS_API_SECRET` in Vercel environment variables
- Ensure you're using the correct credentials for test vs production

### "No flights found"
- Verify IATA airport codes are correct
- Check date format is YYYY-MM-DD
- Try different dates (some routes may not be available)

### "Method not allowed"
- Ensure you're making a POST request, not GET
- Include proper Content-Type header: `application/json`

## 📄 License

MIT License - feel free to use this for your Vapi projects!

## 🚀 Deployment Commands

```bash
# Deploy to production
vercel --prod

# Check deployment status
vercel ls

# View logs
vercel logs
```
