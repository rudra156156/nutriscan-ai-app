# NutriScan AI

A responsive food-scanning and nutrition-tracking starter website with a 3D-inspired interface.

## Features
- Food photo upload / mobile camera capture.
- Optional Gemini Vision photo recognition (requires your own API key).
- Open Food Facts food-product nutrition search.
- A bundled database of 13,398 unique USDA FoodData Central records, categorized as fruit, vegetables, non-veg, dishes and other foods.
- Source-tagged Dairy, Protein, Indian dish and prepared-dish categories, with live counts in the category selector.
- Search and paginate the local catalog by food name and selected category.
- USDA branded products with label-based nutrition and source IDs.
- A curated starter catalog with common Indian and international dishes, plus locally added foods.
- Live food lookup through Open Food Facts and USDA FoodData Central; successful external lookups are saved in `data/food-cache.json`.
- Product barcode lookup by camera or manual entry. Camera access requires browser permission and a secure context (localhost or HTTPS).
- Portion adjustment and a meal builder that combines foods and saves the full meal and its item breakdown to history.
- Calories, protein, carbohydrates, fat and fibre result display.
- Save, sort and delete scan history (JSON file persistence).
- Nearby food-place map using browser geolocation + OpenStreetMap Overpass.
- Editable daily calorie and protein targets.
- Seven-day calorie chart, streak, averages and weekly meal insights.
- Responsive layout with a looping, motion-aware 3D food hero and scan effect.

## Requirements
- Node.js 18 or newer.
- Python 3.11 or newer only when importing the optional USDA branded-food dataset.
- Internet connection for Google Fonts, Leaflet map tiles, Open Food Facts and Overpass.

## Run on Windows (VS Code)
1. Extract the ZIP.
2. Open the `NutriScanAI` folder in VS Code.
3. Open Terminal → New Terminal.
4. Run:
   ```bash
   npm install
   ```
5. Copy `.env.example` to `.env`.
6. (Optional but needed for actual AI photo recognition) Add your Gemini API key to `.env`:
   `GEMINI_API_KEY=your_key_here`
   Get a key at https://aistudio.google.com/app/apikey. Keep this key only in `.env`; never put it in frontend JavaScript or publish it to GitHub.
7. Start:
   ```bash
   npm start
   ```
8. Open http://localhost:3000

## API endpoints
- `GET /api/health` — service status.
- `POST /api/analyze-image` — photo recognition through Gemini, when configured.
- `GET /api/food-search?q=apple` — search the local catalog, Open Food Facts and USDA FoodData Central.
- `GET /api/catalog?q=palak&category=Vegetable&page=1&limit=24` — browse and paginate the local catalog and saved lookups.
- `POST /api/catalog` — save a food or dish with serving size and nutrition values.
- `GET /api/barcode/:code` — look up and cache a product barcode using Open Food Facts.
- `GET /api/scans` — saved scans.
- `POST /api/scans` — save a scan.
- `DELETE /api/scans/:id` — delete a scan.
- `GET /api/goals` — read personal daily targets.
- `PUT /api/goals` — update calorie and protein targets.
- `GET /api/stats` — seven-day totals, streak and goal progress.
- `GET /api/nearby?lat=23.02&lon=72.57&radius=3500` — nearby mapped food places.

## Important accuracy and deployment notes
- Photo-based portion and nutrition values are estimates, not laboratory measurements. A single image cannot reliably determine exact ingredients, cooking oil, recipe quantities or portion weight.
- Open Food Facts is strongest for packaged products; coverage and completeness vary. Missing nutrient values are not treated as zero-quality truth.
- `data/foods.json` is a curated starter list, not an exhaustive list of every regional recipe. Live database coverage varies; cooked-dish nutrition is an estimate and depends on ingredients and serving size. `data/food-cache.json` persists products returned by external lookups.
- `data/usda-foods.json` contains 13,398 unique records compiled from USDA FoodData Central Foundation Foods (October 2026), SR Legacy (April 2018), and FNDDS (2021–2023). Nutrient values are per 100 g; records retain their FDC IDs, data type and USDA source category. Source: [USDA FoodData Central downloads](https://fdc.nal.usda.gov/download-datasets.html).
- `data/usda-branded-foods.json` contains 171,172 USDA FoodData Central Branded records, retaining USDA IDs and manufacturer label nutrients; label values are source-reported, not independent laboratory measurements. In the current USDA import, the non-branded and branded source records provide 93,829 Dairy, 46,065 Protein, 1,043 Indian dish, and 59,296 World dish category matches. Tags overlap; live app totals can be slightly higher because of curated starter foods and saved lookups. The importer allows up to 100,000 eligible products per category when available, but does not invent missing nutrition values.
- To rebuild the full unique catalog from the three extracted USDA JSON downloads, run `node scripts/build-food-catalog.js <directory-containing-extracted-usda-json-files>`.
- To import the USDA branded CSV ZIP, run `python scripts/import-usda-branded-foods.py <path-to-branded-csv-zip> --target-per-category 100000`.
- Nearby results are OpenStreetMap-mapped food places, not a certified list of healthy restaurants. Verify menus, ingredients, opening hours and suitability yourself.
- The JSON history file is suitable for a local demo, not a multi-user production service. Before public deployment, add user authentication, per-user data isolation, database backups, request limits, image validation, privacy policy and secure database storage.
- Do not use this app to diagnose, treat or manage a medical condition.
