const fs = require("fs");
const path = require("path");

const sourceRoot = process.argv[2];
if (!sourceRoot) {
  console.error("Usage: node scripts/build-food-catalog.js <extracted-usda-data-directory>");
  process.exit(1);
}

function findJsonFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? findJsonFiles(fullPath) : entry.name.toLowerCase().endsWith(".json") ? [fullPath] : [];
  });
}

function loadFoodRows(files, pattern) {
  const file = files.find(candidate => pattern.test(path.basename(candidate)));
  if (!file) throw new Error(`Could not find the USDA ${pattern} JSON download.`);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const rows = Object.values(data).find(value => Array.isArray(value) && value.some(item => item?.description));
  if (!rows) throw new Error(`No food records found in ${path.basename(file)}.`);
  return rows;
}

function getNutrient(food, nutrientIds, nutrientNumbers = []) {
  const item = (food.foodNutrients || []).find(entry => {
    const id = String(entry.nutrient?.id ?? entry.nutrientId ?? "");
    const number = String(entry.nutrient?.number ?? entry.nutrientNumber ?? "");
    return nutrientIds.some(value => id === String(value)) || nutrientNumbers.some(value => number === String(value));
  });
  const amount = Number(item?.amount ?? item?.value);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

function classifyFood(food) {
  const category = String(food.foodCategory?.description || food.wweiaFoodCategory?.wweiaFoodCategoryDescription || "").toLowerCase();
  const description = String(food.description || "").toLowerCase();
  if (/fruit/.test(category)) return "Fruit";
  if (/vegetable/.test(category)) return "Vegetable";
  if (/beef|pork|lamb|veal|game|poultry|finfish|shellfish|fish|meat|sausage|egg/.test(category)) return "Non-veg";
  if (/\b(beef|pork|lamb|veal|venison|bison|chicken|turkey|duck|goose|quail|mutton|goat|fish|salmon|tuna|shrimp|prawn|crab|lobster|seafood|shellfish|bacon|ham|sausage|meat|poultry|egg|eggs|anchovy|sardine|oyster|clam|mussel)\b/.test(description)) return "Non-veg";
  if (/legume|beans, peas/.test(category)) return "Vegetable";
  if (/mixed dish|meal|entree|sandwich|pizza|burger|soup|salad|sauce|stew|curry|casserole|dish/.test(category)) return "Dish";
  return "Other food";
}

function classifyTags(food, record) {
  const category = String(food.foodCategory?.description || "").toLowerCase();
  const surveyCategory = String(food.wweiaFoodCategory?.wweiaFoodCategoryDescription || "").toLowerCase();
  const description = String(food.description || "").toLowerCase();
  const categories = `${category} ${surveyCategory}`;
  const tags = [];
  const eggOnly = /^egg\b/.test(description);
  if ((!eggOnly && /\bdairy\b/.test(categories)) ||
      /^(milk|cheese|yogurt|yoghurt|cream|butter|whey|curd|ghee|kefir|ice cream|cottage cheese|sour cream|buttermilk)\b/.test(description)) {
    tags.push("Dairy");
  }
  if (record.protein >= 10 ||
      /\b(meat|poultry|finfish|shellfish|fish|egg|dairy|legume|bean|pea|lentil|nut|seed|soy|tofu)\b/.test(categories)) {
    tags.push("Protein");
  }
  const indianDish = /\b(biryani|tikka|roti|chapati|dosa|idli|sambar|paneer|tandoori|chana|dal|samosa|pakora|paratha|upma|raita|naan|korma|vindaloo|khichdi|pav bhaji|dhokla|thepla|uttapam|jalebi|ladoo|gulab jamun|chole bhature)\b/.test(description);
  const dish = /\b(mixed dish|meal|entree|sandwich|pizza|burger|soup|salad|sauce|stew|casserole|pasta|taco|sushi|curry|prepared)\b/.test(`${description} ${categories}`);
  if (indianDish) tags.push("Indian dish");
  else if (dish) tags.push("World dish");
  return tags;
}

function mapFood(food, dataType) {
  const calories = getNutrient(food, [1008], [208]) || getNutrient(food, [1062], [268]) / 4.184;
  const record = {
    food: String(food.description || "").trim(),
    category: classifyFood(food),
    sourceCategory: String(food.foodCategory?.description || food.wweiaFoodCategory?.wweiaFoodCategoryDescription || ""),
    region: "",
    serving: "100 g",
    calories: Number(calories.toFixed(1)),
    protein: getNutrient(food, [1003], [203]),
    carbs: getNutrient(food, [1005], [205]),
    fat: getNutrient(food, [1004], [204]),
    fiber: getNutrient(food, [1079], [291]),
    source: "USDA FoodData Central",
    sourceId: food.fdcId || null,
    dataType
  };
  if (!record.food || !(record.calories || record.protein || record.carbs || record.fat || record.fiber)) return null;
  record.tags = classifyTags(food, record);
  return record;
}

try {
  const files = findJsonFiles(sourceRoot);
  const sourceGroups = [
    ["foundation", /foundation.*\.json$/i, "Foundation"],
    ["survey", /survey.*\.json$/i, "Survey (FNDDS)"],
    ["legacy", /sr_legacy.*\.json$/i, "SR Legacy"]
  ];
  const uniqueFoods = new Map();
  const categoryPriority = new Map([["Fruit", 0], ["Vegetable", 1], ["Non-veg", 2], ["Dish", 3], ["Other food", 4]]);
  for (const [sourceName, pattern, dataType] of sourceGroups) {
    const rows = loadFoodRows(files, pattern);
    for (const rawFood of rows) {
      const food = mapFood(rawFood, dataType);
      if (!food) continue;
      const key = food.food.toLocaleLowerCase();
      if (!uniqueFoods.has(key)) uniqueFoods.set(key, food);
    }
    console.log(`${sourceName}: ${rows.length} source rows`);
  }

  const output = [...uniqueFoods.values()]
    .sort((a, b) => (categoryPriority.get(a.category) - categoryPriority.get(b.category)) ||
      a.food.localeCompare(b.food));
  const outputPath = process.env.FOOD_CATALOG_OUTPUT || path.join(__dirname, "..", "data", "usda-foods.json");
  fs.writeFileSync(outputPath, JSON.stringify(output));
  const categoryCounts = output.reduce((counts, food) => {
    counts[food.category] = (counts[food.category] || 0) + 1;
    for (const tag of food.tags) counts[tag] = (counts[tag] || 0) + 1;
    return counts;
  }, {});
  console.log(`Wrote ${output.length} unique source-backed foods to ${outputPath}`);
  console.log(JSON.stringify(categoryCounts, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
