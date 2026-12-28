import argparse
import csv
import io
import json
import os
import re
import sqlite3
import tempfile
import zipfile
from pathlib import Path


TAGS = ("Dairy", "Protein", "Indian dish", "World dish")
DAIRY_RE = re.compile(r"\b(dairy|milk|cheese|yogurt|yoghurt|cream|butter|whey|curd|ghee|kefir|casein|ice cream)\b", re.I)
PROTEIN_RE = re.compile(r"\b(protein|meat|poultry|seafood|fish|egg|bean|legume|lentil|tofu|soy|tempeh|nut|seed|jerky|whey)\b", re.I)
INDIAN_RE = re.compile(
    r"\b(indian|biryani|masala|tikka|roti|chapati|dosa|idli|sambar|paneer|tandoori|chana|dal|samosa|pakora|paratha|poha|upma|raita|naan|korma|vindaloo|khichdi|pav bhaji|dhokla|thepla|uttapam|jalebi|ladoo|gulab jamun|chole bhature)\b",
    re.I,
)
WORLD_DISH_RE = re.compile(
    r"\b(ready meals?|prepared meals?|meal kits?|entrees?|pizza|pasta|spaghetti|lasagna|macaroni|soup|stew|salad|sandwich|burger|taco|burrito|sushi|ramen|pad thai|curry|noodles?|dumplings?|falafel|hummus|kebab|paella|enchilada|quesadilla|spring rolls?|meatloaf|chili|casserole|frozen dinners?|prepared foods?)\b",
    re.I,
)


def csv_rows(archive, member):
    with archive.open(member) as binary:
        text = io.TextIOWrapper(binary, encoding="utf-8-sig", newline="")
        yield from csv.DictReader(text)


def find_member(names, filename):
    matches = [name for name in names if name.lower().rsplit("/", 1)[-1] == filename]
    if len(matches) != 1:
        raise ValueError(f"Expected one {filename} in the USDA archive; found {len(matches)}.")
    return matches[0]


def classify_tags(description, category):
    text = f"{description} {category}"
    tags = []
    if DAIRY_RE.search(text):
        tags.append("Dairy")
    if PROTEIN_RE.search(text):
        tags.append("Protein")
    if INDIAN_RE.search(text):
        tags.append("Indian dish")
    elif WORLD_DISH_RE.search(text):
        tags.append("World dish")
    return tags


def read_base_counts(path):
    foods = json.loads(path.read_text(encoding="utf-8"))
    counts = {tag: 0 for tag in TAGS}
    keys = set()
    for food in foods:
        key = f"barcode:{food['barcode']}" if food.get("barcode") else str(food.get("food", "")).lower()
        if key:
            keys.add(key)
        for tag in set([food.get("category"), *(food.get("tags") or [])]):
            if tag in counts:
                counts[tag] += 1
    return counts, keys


def main():
    parser = argparse.ArgumentParser(description="Import source-labeled USDA FoodData Central branded foods.")
    parser.add_argument("archive", type=Path, help="USDA branded-food CSV ZIP")
    parser.add_argument("--base-catalog", type=Path, default=Path("data/usda-foods.json"))
    parser.add_argument("--output", type=Path, default=Path("data/usda-branded-foods.json"))
    parser.add_argument("--target-per-category", type=int, default=100000)
    args = parser.parse_args()
    if args.target_per_category < 1:
        parser.error("--target-per-category must be positive")
    if not args.archive.is_file() or not args.base_catalog.is_file():
        parser.error("The USDA ZIP and existing source-backed catalog must both exist.")

    base_counts, base_keys = read_base_counts(args.base_catalog)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    database_fd, database_name = tempfile.mkstemp(prefix="nutriscan-fdc-", suffix=".sqlite")
    os.close(database_fd)
    output_fd, output_name = tempfile.mkstemp(prefix="nutriscan-branded-", suffix=".json", dir=args.output.parent)
    os.close(output_fd)
    database = sqlite3.connect(database_name)
    database.execute("PRAGMA journal_mode=OFF")
    database.execute("PRAGMA synchronous=OFF")
    database.execute("PRAGMA cache_size=-60000")
    database.executescript(
        """
        CREATE TABLE products (
            fdc_id INTEGER PRIMARY KEY, description TEXT, brand TEXT, barcode TEXT,
            category TEXT, serving_size TEXT, serving_unit TEXT, household TEXT,
            market_country TEXT, tags TEXT
        );
        CREATE TABLE nutrient_values (
            fdc_id INTEGER NOT NULL, nutrient_id INTEGER NOT NULL, amount REAL NOT NULL,
            PRIMARY KEY (fdc_id, nutrient_id)
        );
        """
    )

    try:
        with zipfile.ZipFile(args.archive) as archive:
            names = archive.namelist()
            food_member = find_member(names, "food.csv")
            branded_member = find_member(names, "branded_food.csv")
            nutrient_member = find_member(names, "food_nutrient.csv")

            batch = []
            for row in csv_rows(archive, branded_member):
                try:
                    fdc_id = int(row.get("fdc_id", ""))
                except (TypeError, ValueError):
                    continue
                batch.append((
                    fdc_id,
                    "",
                    row.get("brand_name") or row.get("brand_owner") or "",
                    row.get("gtin_upc") or "",
                    row.get("branded_food_category") or "",
                    row.get("serving_size") or "",
                    row.get("serving_size_unit") or "",
                    row.get("household_serving_fulltext") or "",
                    row.get("market_country") or "",
                    "",
                ))
                if len(batch) >= 10000:
                    database.executemany("INSERT OR REPLACE INTO products VALUES (?,?,?,?,?,?,?,?,?,?)", batch)
                    batch.clear()
            if batch:
                database.executemany("INSERT OR REPLACE INTO products VALUES (?,?,?,?,?,?,?,?,?,?)", batch)
            database.commit()
            print(f"Loaded {database.execute('SELECT COUNT(*) FROM products').fetchone()[0]:,} branded product rows.")

            batch = []
            for row in csv_rows(archive, food_member):
                if not str(row.get("data_type", "")).lower().startswith("branded"):
                    continue
                try:
                    fdc_id = int(row.get("fdc_id", ""))
                except (TypeError, ValueError):
                    continue
                batch.append((row.get("description") or "", fdc_id))
                if len(batch) >= 10000:
                    database.executemany("UPDATE products SET description=? WHERE fdc_id=?", batch)
                    batch.clear()
            if batch:
                database.executemany("UPDATE products SET description=? WHERE fdc_id=?", batch)
            database.commit()

            cursor = database.execute("SELECT fdc_id, description, category FROM products WHERE description <> ''")
            batch = []
            for fdc_id, description, category in cursor:
                tags = classify_tags(description, category)
                if tags:
                    batch.append((json.dumps(tags), fdc_id))
                if len(batch) >= 10000:
                    database.executemany("UPDATE products SET tags=? WHERE fdc_id=?", batch)
                    batch.clear()
            if batch:
                database.executemany("UPDATE products SET tags=? WHERE fdc_id=?", batch)
            database.commit()

            candidates = {row[0] for row in database.execute("SELECT fdc_id FROM products WHERE tags <> ''")}
            if not candidates:
                raise ValueError("No branded products matched the requested food categories.")
            nutrient_ids = {1008, 1003, 1005, 1004, 1079, 2047, 2048}
            batch = []
            rows_read = 0
            for row in csv_rows(archive, nutrient_member):
                try:
                    fdc_id = int(row.get("fdc_id", ""))
                    nutrient_id = int(row.get("nutrient_id", ""))
                    amount = float(row.get("amount", ""))
                except (TypeError, ValueError):
                    continue
                if fdc_id in candidates and nutrient_id in nutrient_ids:
                    batch.append((fdc_id, nutrient_id, amount))
                rows_read += 1
                if len(batch) >= 25000:
                    database.executemany("INSERT OR REPLACE INTO nutrient_values VALUES (?,?,?)", batch)
                    batch.clear()
                if rows_read % 2000000 == 0:
                    print(f"Scanned {rows_read:,} nutrient rows...")
            if batch:
                database.executemany("INSERT OR REPLACE INTO nutrient_values VALUES (?,?,?)", batch)
            database.commit()

            query = """
                SELECT p.fdc_id, p.description, p.brand, p.barcode, p.category,
                       p.market_country, p.tags,
                       COALESCE(MAX(CASE WHEN n.nutrient_id=1008 THEN n.amount END),
                                MAX(CASE WHEN n.nutrient_id=2047 THEN n.amount END),
                                MAX(CASE WHEN n.nutrient_id=2048 THEN n.amount END)) AS calories,
                       MAX(CASE WHEN n.nutrient_id=1003 THEN n.amount END) AS protein,
                       MAX(CASE WHEN n.nutrient_id=1005 THEN n.amount END) AS carbs,
                       MAX(CASE WHEN n.nutrient_id=1004 THEN n.amount END) AS fat,
                       MAX(CASE WHEN n.nutrient_id=1079 THEN n.amount END) AS fiber
                FROM products p JOIN nutrient_values n ON n.fdc_id=p.fdc_id
                WHERE p.tags <> ''
                GROUP BY p.fdc_id, p.description, p.brand, p.barcode, p.category,
                         p.market_country, p.tags
                HAVING calories IS NOT NULL AND protein IS NOT NULL AND carbs IS NOT NULL
                   AND fat IS NOT NULL AND fiber IS NOT NULL
                ORDER BY p.fdc_id
            """
            counts = dict(base_counts)
            seen_keys = set(base_keys)
            written = 0
            with open(output_name, "w", encoding="utf-8", newline="") as output:
                output.write("[")
                first = True
                for row in database.execute(query):
                    (fdc_id, description, brand, barcode, category, country, encoded_tags,
                     calories, protein, carbs, fat, fiber) = row
                    key = f"barcode:{barcode}" if barcode and barcode.isdigit() and 8 <= len(barcode) <= 14 else description.lower()
                    if not key or key in seen_keys:
                        continue
                    tags = [tag for tag in json.loads(encoded_tags) if counts[tag] < args.target_per_category]
                    if not tags:
                        continue
                    seen_keys.add(key)
                    for tag in tags:
                        counts[tag] += 1
                    record = {
                        "food": description,
                        "category": "Packaged food",
                        "region": country,
                        "serving": "100 g",
                        "calories": round(calories, 1),
                        "protein": round(protein, 2),
                        "carbs": round(carbs, 2),
                        "fat": round(fat, 2),
                        "fiber": round(fiber, 2),
                        "source": "USDA FoodData Central (Branded label)",
                        "sourceId": fdc_id,
                        "dataType": "Branded",
                        "sourceCategory": category,
                        "tags": tags,
                    }
                    if brand:
                        record["brand"] = brand
                    if barcode and barcode.isdigit() and 8 <= len(barcode) <= 14:
                        record["barcode"] = barcode
                    if not first:
                        output.write(",")
                    json.dump(record, output, ensure_ascii=False, separators=(",", ":"))
                    first = False
                    written += 1
                output.write("]")
                output.flush()
                os.fsync(output.fileno())
            os.replace(output_name, args.output)
            print(f"Wrote {written:,} branded products to {args.output}")
            print("Source-backed category totals including the existing catalog:")
            print(json.dumps(counts, indent=2))
    finally:
        database.close()
        if os.path.exists(database_name):
            os.remove(database_name)
        if os.path.exists(output_name):
            os.remove(output_name)


if __name__ == "__main__":
    main()
