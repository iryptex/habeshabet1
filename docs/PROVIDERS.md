# Sports data providers (researched November 2026)

Prices, limits and terms change. **Re-check each provider's own pricing and terms page before paying.**

## What matters for a sportsbook

1. **Coverage:** leagues, pre-match markets, live odds.
2. **Update speed:** how often live odds refresh, and how many requests your plan allows.
3. **Licence:** whether you may *display the odds publicly to customers* on a commercial site.

## API-Football (api-football.com / API-Sports)

- Pre-match and live odds are included in all plans, and the odds and fixtures endpoints cover the markets we need (1X2, double chance, over/under, both teams to score, draw no bet).
- **Odds are not exclusive "bookmaker prices" you own:** they are aggregated from bookmakers, and the provider's terms say you are responsible for checking and obtaining any licences needed to publish the data in your own product, and that it grants no commercial rights over the competitions themselves.
- A free plan exists for testing (small daily limit). Paid plans raise the daily request limit.
- **Verdict:** a good choice to build and test with. For a public, revenue-generating sportsbook, ask their support in writing whether your use is permitted before launch.

## The Odds API
Cheap and simple, strong on bookmaker comparison, but football league depth and live (in-play) odds are more limited. Better for odds comparison than for a full sportsbook.

## LSports and Sportradar
Enterprise-grade feeds built for licensed operators: wide coverage, fast live odds, explicit commercial licences. Pricing is by quotation and usually requires proof of a gambling licence. This is the realistic route for a real-money product.

## Others seen while researching
Sportmonks (odds from 30+ bookmakers, pricing on request for in-play odds), TheRundown (commercial display from its Pro plan, odds delayed 30s). Not integrated.

## Recommendation
Stage 1 (now): sample data. Stage 2: API-Football on a low plan to test real fixtures/odds with demo credits. Before any real-money step: licensed data feed (LSports/Sportradar), a gambling licence, and an authorised payment provider.

## Request budget
`API_FOOTBALL_DAILY_BUDGET` in `.env` must equal your plan's daily limit. The app counts its own requests, reads the provider's remaining-quota header, and stops calling when either runs low. Typical usage: fixtures sync (3-4 calls per run), pre-match odds (one call per page, capped by `API_FOOTBALL_MAX_ODDS_PAGES`), live sync (2 calls per run only while matches are live).
