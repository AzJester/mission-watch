# Data sources

Every figure in Mission Watch comes from one of these public sources. The app fetches each on its own schedule, from the server, and keeps the last good answer. None of them is told who is looking at the app.

Terms were read in December 2026. Sources change their terms; check again before relying on any of them for company use.

## Space

| Panel | Source | Checked every | Terms and limits |
|---|---|---|---|
| Launch schedule, mission events | [Launch Library 2, The Space Devs](https://thespacedevs.com/llapi) | 20 and 30 minutes | Free tier allows 15 requests an hour per address; the app uses about 8. Attribution is encouraged. Community-maintained, so times and statuses can lag the operator's own announcement. |
| Space weather | [NOAA Space Weather Prediction Center](https://www.swpc.noaa.gov/) | 5 minutes | US government work, public domain. |
| Orbital catalog, station tracks, close approaches | [CelesTrak](https://celestrak.org/) | 3 hours | Free to use. Each file may be fetched at most once per two-hour update, and repeated errors get an address blocked. Close approaches are CelesTrak's SOCRATES predictions from public orbital elements; they are screening estimates, not operator-grade conjunction assessments. |

Station positions are computed in the browser from the catalogued orbital elements. They are predictions, good to a few kilometres when the elements are fresh.

## Exploration and lunar

| Panel | Source | Checked every | Terms and limits |
|---|---|---|---|
| Deep Space Network | [NASA Deep Space Network Now](https://eyes.nasa.gov/apps/dsn-now/) | 1 minute | NASA material is generally not subject to copyright. Credit NASA. No NASA endorsement is implied. The feed behind the public page has no stated terms of its own. It shows what each antenna is pointed at, not mission health. |

## Critical infrastructure

| Panel | Source | Checked every | Terms and limits |
|---|---|---|---|
| Severe weather alerts | [National Weather Service](https://www.weather.gov/documentation/services-web-api) | 5 minutes | US government work, public domain. No endorsement implied. Only alerts marked Extreme or Severe are shown. |
| Power outages | [Oak Ridge National Laboratory, ODIN](https://ornl.opendatasoft.com/explore/dataset/odin-real-time-outages-county/) | 10 minutes | No licence is stated. Only utilities that report voluntarily are included, so totals are lower than the true national figure and a state with no reports is not a state with no outages. |
| Federal disaster declarations | [FEMA, OpenFEMA](https://www.fema.gov/about/openfema/data-sets) | 1 hour | Required notice: "This product uses the Federal Emergency Management Agency's OpenFEMA API, but is not endorsed by FEMA. The Federal Government or FEMA cannot vouch for the data or analyses derived from these data after the data have been retrieved from the Agency's website(s)." OpenFEMA's terms also describe the permitted use narrowly; have counsel read them before company use. |
| Earthquakes | [U.S. Geological Survey](https://earthquake.usgs.gov/earthquakes/feed/) | 5 minutes | US public domain. Credit: U.S. Geological Survey. Magnitude 2.5 and above, past day; early magnitudes are revised. |
| Drought | [U.S. Drought Monitor](https://droughtmonitor.unl.edu) | 6 hours | Required notice: "The U.S. Drought Monitor is jointly produced by the National Drought Mitigation Center at the University of Nebraska-Lincoln, the U.S. Department of Agriculture, the National Oceanic and Atmospheric Administration and NASA. Data courtesy of NDMC, via https://droughtmonitor.unl.edu." Published weekly, on Thursdays. |
| River flooding | [NOAA National Water Prediction Service](https://water.noaa.gov/) | 15 minutes | US government work. No terms are stated for the service. Counts are of gauges, not of rivers or places. |
| Industrial control system advisories | [CISA, CSAF advisory repository](https://github.com/cisagov/CSAF) | 1 hour | No licence is stated for the repository. It republishes vendor advisories. The severity shown is the highest base score in the advisory. |
| Grid demand and generation | [U.S. Energy Information Administration](https://www.eia.gov/opendata/) | Not built | Public domain, needs a free key. |

## Cyber

| Panel | Source | Checked every | Terms and limits |
|---|---|---|---|
| Vulnerabilities being exploited | [CISA Known Exploited Vulnerabilities catalog](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) | 1 hour | Creative Commons CC0 1.0. No CISA endorsement implied. The "federal fix due" date binds US federal civilian agencies only. |

## Map and typeface

- Coastlines and borders: [Natural Earth](https://www.naturalearthdata.com/), public domain, through the `world-atlas` package.
- US state and county outlines: US Census Bureau cartographic boundary files, through the `us-atlas` package.
- Map drawing: [MapLibre GL JS](https://maplibre.org/), BSD 3-Clause. No outside map service is contacted.
- Typeface: Archivo, SIL Open Font License 1.1.

## Video

Streams are embedded from YouTube's privacy-enhanced player and only load when someone presses play. Each broadcaster controls whether its stream may be embedded and when it is live. The channels are listed in `server/video.ts`.
