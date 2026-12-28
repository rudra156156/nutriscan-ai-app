const $ = id => document.getElementById(id);
let currentResult = null, baseResult = null, selectedFile = null, map, markers = [], barcodeScanner = null, mealItems = [], catalogPageInfo = null;
const api = async (url, options={}) => {
  const r = await fetch(url, options);
  const data = await r.json().catch(()=>({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
};
let currentAccount=null, resetEmail="";
function showAuthMode(mode){
  const titles={login:"Welcome back",register:"Create your account",forgot:"Reset your password",reset:"Enter your OTP"};
  $("authTitle").textContent=titles[mode]||titles.login;
  ["login","register","forgot","reset"].forEach(name=>$(""+name+"Form").classList.toggle("hidden",name!==mode));
  $("accountPanel").classList.add("hidden");
  $("authTabs").classList.toggle("hidden",mode==="reset");
  $("authTabs").querySelectorAll("[data-auth-tab]").forEach(button=>button.classList.toggle("active",button.dataset.authTab===mode));
}
function showAccountPanel(){
  $("authTitle").textContent="Your NutriScan account";
  ["login","register","forgot","reset"].forEach(name=>$(""+name+"Form").classList.add("hidden"));
  $("authTabs").classList.add("hidden");
  $("accountPanel").classList.remove("hidden");
  $("accountName").textContent=currentAccount.name;
  $("accountEmail").textContent=currentAccount.email;
  $("accountInitial").textContent=currentAccount.name.charAt(0).toLocaleUpperCase();
}
async function loadAccount(){
  try{
    const data=await api("/api/auth/me");
    currentAccount=data.user;
    if(currentAccount){
      $("accountButton").textContent=currentAccount.name.charAt(0).toLocaleUpperCase();
      $("accountButton").title=`Signed in as ${currentAccount.name}`;
    }else{
      $("accountButton").textContent="R";
      $("accountButton").title="Sign in or create account";
    }
  }catch{
    currentAccount=null;
    $("accountButton").textContent="R";
    $("accountButton").title="Sign in or create account";
  }
  renderDashboard();
}
function renderDashboard(){
  const signedIn=Boolean(currentAccount);
  const name=signedIn?currentAccount.name:"Guest user";
  const email=signedIn?currentAccount.email:"Sign in to save your progress";
  $("dashboardName").textContent=name;
  $("dashboardEmail").textContent=email;
  $("dashboardInitial").textContent=signedIn?name.charAt(0).toLocaleUpperCase(): "N";
  $("dashboardGreeting").textContent=signedIn?`Good day, ${name.split(" ")[0]}.`:"Good day, guest.";
  $("dashboardStatus").textContent=signedIn?"Your account is saved in the secure SQLite database.":"Create an account to keep your nutrition data securely saved.";
  $("dashboardProfileName").textContent=name;
  $("dashboardProfileEmail").textContent=signedIn?email:"Not signed in";
  $("dashboardMemberSince").textContent=signedIn?new Date(currentAccount.createdAt).toLocaleDateString(): "—";
  $("dashboardAccountButton").textContent=signedIn?"Manage account":"Sign in / Register";
}
$("accountButton").onclick=()=>{
  if(currentAccount)showAccountPanel();else showAuthMode("login");
  $("authDialog").showModal();
};
$("dashboardAccountButton").onclick=()=>{$("accountButton").click()};
$("editDashboardAccount").onclick=()=>{$("accountButton").click()};
$("mobileProfile").onclick=()=>{$("accountButton").click()};
function updateMobileNav(){
  const section=location.hash.slice(1)||"dashboard";
  document.querySelectorAll("[data-mobile-nav]").forEach(item=>{
    item.classList.toggle("active",item.dataset.mobileNav===section);
  });
}
window.addEventListener("hashchange",updateMobileNav);
updateMobileNav();
$("closeAuth").onclick=()=>$("authDialog").close();
$("authTabs").onclick=e=>{
  const button=e.target.closest("[data-auth-tab]");
  if(button)showAuthMode(button.dataset.authTab);
};
$("loginForm").onsubmit=async e=>{
  e.preventDefault();
  try{
    const data=await api("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:$("loginEmail").value,password:$("loginPassword").value})});
    currentAccount=data.user;$("authDialog").close();await loadAccount();toast(`Welcome back, ${currentAccount.name}.`);
  }catch(error){toast(error.message)}
};
$("registerForm").onsubmit=async e=>{
  e.preventDefault();
  try{
    const data=await api("/api/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:$("registerName").value,email:$("registerEmail").value,password:$("registerPassword").value})});
    currentAccount=data.user;$("authDialog").close();await loadAccount();toast(`Account created. Welcome, ${currentAccount.name}.`);
  }catch(error){toast(error.message)}
};
$("forgotForm").onsubmit=async e=>{
  e.preventDefault();
  resetEmail=$("forgotEmail").value.trim();
  try{
    const data=await api("/api/auth/forgot",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:resetEmail})});
    if(data.developmentOtp){
      $("resetHelp").textContent=`Local demo OTP: ${data.developmentOtp}. It expires in 10 minutes.`;
      toast(`Your OTP is ${data.developmentOtp}.`);
    }else{
      $("resetHelp").textContent="If the account exists, an OTP has been generated.";
      toast(data.message||"OTP request complete.");
    }
    showAuthMode("reset");
  }catch(error){toast(error.message)}
};
$("resetForm").onsubmit=async e=>{
  e.preventDefault();
  try{
    await api("/api/auth/reset",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:resetEmail,otp:$("resetOtp").value,password:$("resetPassword").value})});
    $("authDialog").close();showAuthMode("login");toast("Password updated. Sign in with your new password.");
  }catch(error){toast(error.message)}
};
$("logoutAccount").onclick=async()=>{
  try{
    await api("/api/auth/logout",{method:"POST"});
    currentAccount=null;$("authDialog").close();await loadAccount();toast("Signed out.");
  }catch(error){toast(error.message)}
};
function toast(msg){const t=$("toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2600)}
function num(v){return Math.max(0,Number(v)||0)}
function setResult(d){
  baseResult={food:d.food,serving:d.serving||"100 g",calories:num(d.calories),protein:num(d.protein),carbs:num(d.carbs),fat:num(d.fat),fiber:num(d.fiber),notes:d.notes||`Nutrition values from ${d.source||"NutriScan curated estimate"}; actual values vary by recipe and portion.`};
  $("portionAmount").value=1;
  updatePortionResult();
  $("nutritionResult").scrollIntoView({behavior:"smooth",block:"nearest"});
}
function updatePortionResult(){
  if(!baseResult)return;
  const multiplier=Number($("portionAmount").value);
  if(!Number.isFinite(multiplier)||multiplier<0.1||multiplier>20)return;
  currentResult={
    food:baseResult.food,
    serving:multiplier===1?baseResult.serving:`${Number(multiplier.toFixed(1))} × ${baseResult.serving}`,
    calories:baseResult.calories*multiplier,
    protein:baseResult.protein*multiplier,
    carbs:baseResult.carbs*multiplier,
    fat:baseResult.fat*multiplier,
    fiber:baseResult.fiber*multiplier,
    notes:baseResult.notes
  };
  $("emptyResult").classList.add("hidden");$("nutritionResult").classList.remove("hidden");$("resultState").textContent="RESULT READY";
  $("resultFood").textContent=currentResult.food;$("resultServing").textContent=currentResult.serving;
  $("resultCalories").textContent=Math.round(currentResult.calories);
  ["protein","carbs","fat","fiber"].forEach(k=>{$("result"+k[0].toUpperCase()+k.slice(1)).textContent=currentResult[k].toFixed(1)+"g";$(""+k+"Bar").style.width=Math.min(100,currentResult[k]*2)+"%"});
  $("resultNotes").textContent=currentResult.notes;
}
async function loadHistory(){
  try{
    let rows=await api("/api/scans");const sort=$("sortHistory").value;
    if(sort==="old")rows.reverse();if(sort==="cal")rows.sort((a,b)=>b.calories-a.calories);
    $("historyCount").textContent=`${rows.length} records`;
    const today=new Date().toDateString(), todays=rows.filter(x=>new Date(x.createdAt).toDateString()===today);
    $("todayCalories").innerHTML=`${Math.round(todays.reduce((s,x)=>s+x.calories,0))} <small>kcal</small>`;
    $("todayProtein").innerHTML=`${todays.reduce((s,x)=>s+x.protein,0).toFixed(1)} <small>g</small>`;
    $("todayMeals").textContent=todays.length;
    const kcal=todays.reduce((s,x)=>s+x.calories,0);$("goalText").textContent=`${Math.round(kcal/2000*100)}% of 2,000 kcal`;$("goalBar").style.width=Math.min(100,kcal/2000*100)+"%";
    $("historyList").innerHTML=rows.length?rows.map(x=>`<div class="history-row"><div class="history-food"><span class="history-emoji">🥙</span><div><strong>${escapeHtml(x.food)}</strong><small>${new Date(x.createdAt).toLocaleString()}</small>${x.items?.length?`<details class="history-items"><summary>${x.items.length} foods in meal</summary><small>${x.items.map(item=>escapeHtml(`${item.food} · ${item.serving}`)).join(" · ")}</small></details>`:""}</div></div><div class="history-metric">${Math.round(x.calories)} kcal<small>ENERGY</small></div><div class="history-metric">${x.protein.toFixed(1)} g<small>PROTEIN</small></div><div class="history-metric">${x.carbs.toFixed(1)} g<small>CARBS</small></div><button class="delete-scan" data-delete="${x.id}" title="Delete scan">×</button></div>`).join(""):`<div class="history-empty">No saved meals yet. Your scans will appear here.</div>`;
  }catch(e){$("historyList").innerHTML=`<div class="history-empty">${escapeHtml(e.message)}</div>`}
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
$("choosePhoto").onclick=()=>$("foodImage").click();$("changePhoto").onclick=()=>$("foodImage").click();
$("foodImage").onchange=e=>{const f=e.target.files[0];if(!f)return;if(f.size>8*1024*1024){toast("Please choose an image under 8 MB.");return}if(!f.type.startsWith("image/")){toast("Choose an image file.");return}selectedFile=f;$("preview").src=URL.createObjectURL(f);$("previewWrap").classList.remove("hidden");$("dropZone").classList.add("hidden")};
$("analyzeBtn").onclick=async()=>{if(!selectedFile)return;const b=$("analyzeBtn");b.disabled=true;b.textContent="Analysing…";try{const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(",")[1]);r.onerror=reject;r.readAsDataURL(selectedFile)});const d=await api("/api/analyze-image",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({image:base64,mimeType:selectedFile.type})});setResult(d);toast("Meal analysed — check the estimate.")}catch(e){toast(e.message)}finally{b.disabled=false;b.textContent="Analyse meal ✦"}};
function renderSearchResults(items, emptyMessage="No nutrition data found. Try another food name.", warnings=[], pageInfo=null){
  const box=$("searchResults");
  box._items=items;
  const selectedCategory=pageInfo&&$("foodCategory").value;
  const cards=items.slice(0,24).map((x,i)=>{const categoryLabel=selectedCategory&&(x.category===selectedCategory||(Array.isArray(x.tags)&&x.tags.includes(selectedCategory)))?selectedCategory:x.brand||x.category||x.source||"NutriScan catalog";return `<div class="search-item"><div><strong>${escapeHtml(x.food)}</strong><small>${escapeHtml([categoryLabel,x.region,x.source].filter(Boolean).join(" · "))} · ${Math.round(x.calories)} kcal / ${escapeHtml(x.serving||"100 g")}</small></div><button data-pick="${i}">View nutrition</button></div>`}).join("");
  box.innerHTML=(cards||`<small>${escapeHtml(emptyMessage)}</small>`)+warnings.map(w=>`<small class="lookup-warning">${escapeHtml(w)}</small>`).join("");
  catalogPageInfo=pageInfo;
  $("catalogPager").classList.toggle("hidden",!pageInfo);
  if(pageInfo){
    const first=(pageInfo.page-1)*pageInfo.limit+1;
    const last=Math.min(pageInfo.page*pageInfo.limit,pageInfo.total);
    $("catalogPageText").textContent=pageInfo.total?`Showing ${first.toLocaleString()}–${last.toLocaleString()} of ${pageInfo.total.toLocaleString()} foods · Page ${pageInfo.page} of ${pageInfo.pages}`:"No matching foods";
    $("previousCatalog").disabled=pageInfo.page<=1;
    $("nextCatalog").disabled=pageInfo.page>=pageInfo.pages;
  }
}
$("foodSearch").onsubmit=async e=>{e.preventDefault();const q=$("foodQuery").value.trim();if(!q)return;if($("foodCategory").value){await loadCatalogPage(1);return}const box=$("searchResults");box.innerHTML="<small>Searching local and global food databases…</small>";try{const d=await api("/api/food-search?q="+encodeURIComponent(q));renderSearchResults(d.results, "No nutrition data found. Try another food name.",d.warnings||[])}catch(err){box.textContent=err.message}};
async function loadCatalogPage(page=1){
  const box=$("searchResults");box.innerHTML="<small>Loading saved food catalog…</small>";
  try{
    const params=new URLSearchParams({page:String(page),limit:"24"});
    const query=$("foodQuery").value.trim();
    if(query)params.set("q",query);
    if($("foodCategory").value)params.set("category",$("foodCategory").value);
    const d=await api("/api/catalog?"+params.toString());
    renderSearchResults(d.results,"No foods in this category yet.",[],d);
  }catch(error){box.textContent=error.message}
}
function updateCatalogCategoryCounts(counts,total){
  Array.from($("foodCategory").options).forEach(option=>{
    const category=option.value;
    option.textContent=`${category||"All foods"} (${Number(category?counts[category]||0:total).toLocaleString()})`;
  });
}
$("browseCatalog").onclick=()=>loadCatalogPage(1);
$("foodCategory").onchange=()=>loadCatalogPage(1);
$("previousCatalog").onclick=()=>{if(catalogPageInfo?.page>1)loadCatalogPage(catalogPageInfo.page-1)};
$("nextCatalog").onclick=()=>{if(catalogPageInfo&&catalogPageInfo.page<catalogPageInfo.pages)loadCatalogPage(catalogPageInfo.page+1)};
$("searchResults").onclick=e=>{const b=e.target.closest("[data-pick]");if(b){setResult($("searchResults")._items[Number(b.dataset.pick)]);toast("Nutrition details loaded.")}};
$("barcodeForm").onsubmit=async e=>{e.preventDefault();await lookupBarcode($("barcodeInput").value.trim())};
async function lookupBarcode(code){
  if(!/^\d{8,14}$/.test(code)){toast("Enter a valid 8–14 digit barcode.");return}
  await stopBarcodeCamera();
  $("startBarcode").disabled=true;$("startBarcode").textContent="Looking up product…";
  try{const product=await api(`/api/barcode/${encodeURIComponent(code)}`);setResult(product);toast("Product found and saved to the catalog.");}
  catch(e){toast(e.message)}
  finally{$("startBarcode").disabled=false;$("startBarcode").textContent="▦ Scan barcode with camera"}
}
async function stopBarcodeCamera(){
  const scanner=barcodeScanner;
  barcodeScanner=null;
  if(scanner){
    try{if(scanner.isScanning)await scanner.stop();scanner.clear()}
    catch(error){console.error("Could not stop the barcode camera:",error)}
  }
  $("barcodeReader").replaceChildren();$("barcodeReader").classList.add("hidden");
  if($("startBarcode")){$("startBarcode").disabled=false;$("startBarcode").textContent="▦ Scan barcode with camera"}
}
$("startBarcode").onclick=async()=>{
  if(barcodeScanner?.isScanning){await stopBarcodeCamera();return}
  if(!window.Html5Qrcode||!window.Html5QrcodeSupportedFormats){toast("Camera scanner could not load. Enter the barcode digits instead.");return}
  const button=$("startBarcode");button.disabled=true;button.textContent="Starting camera…";
  try{
    const formats=window.Html5QrcodeSupportedFormats;
    const reader=$("barcodeReader");reader.classList.remove("hidden");
    barcodeScanner=new window.Html5Qrcode("barcodeReader",{
      formatsToSupport:[formats.EAN_13,formats.EAN_8,formats.UPC_A,formats.UPC_E],
      verbose:false
    });
    await barcodeScanner.start(
      {facingMode:"environment"},
      {fps:10,qrbox:{width:260,height:120},aspectRatio:2},
      async decodedText=>{const code=decodedText.replace(/\D/g,"");$("barcodeInput").value=code;await lookupBarcode(code)},
      ()=>{}
    );
    button.disabled=false;button.textContent="Stop barcode camera";
  }catch(error){await stopBarcodeCamera();toast(error.message||"Could not start the camera. Check browser permission.")}
};
window.addEventListener("pagehide",()=>{if(barcodeScanner?.isScanning)barcodeScanner.stop().catch(error=>console.error("Could not stop the barcode camera:",error))});
function renderMealBuilder(){
  const totals=mealItems.reduce((sum,item)=>{
    ["calories","protein","carbs","fat","fiber"].forEach(key=>sum[key]+=item[key]);
    return sum;
  },{calories:0,protein:0,carbs:0,fat:0,fiber:0});
  $("mealItems").innerHTML=mealItems.length?mealItems.map((item,index)=>`
    <div class="meal-item">
      <span class="meal-item-index">${index+1}</span>
      <div><strong>${escapeHtml(item.food)}</strong><small>${escapeHtml(item.serving)}</small></div>
      <b>${Math.round(item.calories)} kcal</b>
      <button type="button" data-remove-meal="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.food)}">×</button>
    </div>`).join(""):`<div class="meal-empty">Add foods from your search, barcode or photo result to build a meal.</div>`;
  $("mealCalories").innerHTML=`${Math.round(totals.calories).toLocaleString()} <small>kcal</small>`;
  $("mealProtein").innerHTML=`${totals.protein.toFixed(1)} <small>g</small>`;
  $("mealCarbs").innerHTML=`${totals.carbs.toFixed(1)} <small>g</small>`;
  $("mealFat").innerHTML=`${totals.fat.toFixed(1)} <small>g</small>`;
  $("mealFiber").innerHTML=`${totals.fiber.toFixed(1)} <small>g</small>`;
  $("saveMeal").disabled=!mealItems.length;
  $("clearMeal").disabled=!mealItems.length&&!$("mealName").value;
}
$("portionAmount").oninput=updatePortionResult;
$("addMealItem").onclick=()=>{
  if(!currentResult)return;
  if(mealItems.length>=30){toast("A meal can contain up to 30 foods.");return}
  mealItems.push({id:`${Date.now()}-${Math.random().toString(16).slice(2)}`,...currentResult});
  renderMealBuilder();
  toast(`${currentResult.food} added to your meal.`);
};
$("mealItems").onclick=e=>{
  const button=e.target.closest("[data-remove-meal]");
  if(!button)return;
  mealItems=mealItems.filter(item=>item.id!==button.dataset.removeMeal);
  renderMealBuilder();
};
$("clearMeal").onclick=()=>{
  mealItems=[];
  $("mealName").value="";
  renderMealBuilder();
};
$("mealName").oninput=renderMealBuilder;
$("saveMeal").onclick=async()=>{
  if(!mealItems.length)return;
  $("saveMeal").disabled=true;
  const totals=mealItems.reduce((sum,item)=>{
    ["calories","protein","carbs","fat","fiber"].forEach(key=>sum[key]+=item[key]);
    return sum;
  },{calories:0,protein:0,carbs:0,fat:0,fiber:0});
  const composition=mealItems.map(item=>`${item.food} (${item.serving})`).join(", ");
  const label=$("mealName").value.trim()||mealItems.slice(0,3).map(item=>item.food).join(" + ")+(mealItems.length>3?` + ${mealItems.length-3} more`:"");
  try{
    await api("/api/scans",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
      food:label,serving:`${mealItems.length} food portions`,...totals,
      notes:`Meal composition: ${composition}`,
      items:mealItems.map(({food,serving,calories,protein,carbs,fat,fiber})=>({food,serving,calories,protein,carbs,fat,fiber}))
    })});
    mealItems=[];$("mealName").value="";renderMealBuilder();
    loadHistory();loadStats();toast("Complete meal saved to your food journal.");
  }catch(error){toast(error.message)}
  finally{if(mealItems.length)$("saveMeal").disabled=false}
};
$("openFoodDialog").onclick=()=>$("foodDialog").showModal();
$("closeFoodDialog").onclick=()=>$("foodDialog").close();
$("customFoodForm").onsubmit=async e=>{
  e.preventDefault();
  const submit=$("customFoodForm").querySelector('[type="submit"]');
  submit.disabled=true;
  try{
    const food=await api("/api/catalog",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
      food:$("customFoodName").value,
      category:$("customFoodCategory").value,
      region:$("customFoodRegion").value,
      serving:$("customFoodServing").value,
      calories:$("customFoodCalories").value,
      protein:$("customFoodProtein").value,
      carbs:$("customFoodCarbs").value,
      fat:$("customFoodFat").value,
      fiber:$("customFoodFiber").value
    })});
    $("foodDialog").close();$("customFoodForm").reset();$("customFoodServing").value="100 g";
    $("foodQuery").value=food.food;renderSearchResults([food]);setResult(food);
    toast("Food saved to your local catalog.");
  }catch(error){toast(error.message)}
  finally{submit.disabled=false}
};
$("saveScan").onclick=async()=>{if(!currentResult)return;try{await api("/api/scans",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(currentResult)});toast("Saved to your food journal.");loadHistory();loadStats()}catch(e){toast(e.message)}};
$("historyList").onclick=async e=>{const b=e.target.closest("[data-delete]");if(!b)return;if(!confirm("Delete this saved scan?"))return;try{await api("/api/scans/"+encodeURIComponent(b.dataset.delete),{method:"DELETE"});loadHistory();loadStats();toast("Scan deleted.")}catch(err){toast(err.message)}};
$("sortHistory").onchange=loadHistory;

const discoverySeeds={
  Indian:["Palak Paneer","Masala Dal","Chana Masala","Rajma Chawal","Paneer Tikka","Vegetable Biryani","Dosa","Idli Sambar","Khichdi","Roti Sabzi"],
  Mediterranean:["Greek Salad","Mediterranean Bowl","Chickpea Hummus Plate","Falafel Bowl","Lentil Soup","Tabbouleh","Stuffed Pepper","Grilled Vegetable Pita","Caprese Salad","Quinoa Mezze"],
  Asian:["Miso Vegetable Soup","Vietnamese Fresh Rolls","Tofu Stir Fry","Sushi Bowl","Soba Salad","Thai Vegetable Curry","Kimchi Rice Bowl","Edamame Salad","Buddha Bowl","Vegetable Ramen"],
  Mexican:["Black Bean Tacos","Ceviche Style Salad","Bean Burrito Bowl","Guacamole Vegetable Plate","Mexican Corn Salad","Veggie Enchiladas","Pico de Gallo Bowl","Lentil Quesadilla","Mushroom Tacos","Sweet Potato Bowl"],
  Fruit:["Apple Berry Bowl","Citrus Fruit Cup","Mango Chia Bowl","Papaya Lime Plate","Banana Oat Bowl","Pear Walnut Salad","Pineapple Mint Cup","Grapefruit Yogurt Bowl","Kiwi Fruit Plate","Mixed Melon Bowl"],
  Vegetables:["Rainbow Vegetable Plate","Roasted Vegetable Bowl","Broccoli Quinoa","Spinach Salad","Cabbage Slaw","Carrot Beet Salad","Pumpkin Soup","Cauliflower Rice","Green Bean Bowl","Zucchini Noodle Plate"],
  "Plant-based":["Quinoa Garden Bowl","Lentil Protein Bowl","Chickpea Salad","Tofu Vegetable Bowl","Tempeh Greens Plate","Black Bean Bowl","Edamame Protein Plate","Seitan Vegetable Bowl","Mushroom Lentil Bowl","Bean Sprout Salad"]
};
const discoveryPrefixes=["Light","Fresh","Spiced","Herb","Protein","Fiber-rich","Roasted","Grilled","Steamed","Garden","Crunchy","Citrus","Warm","Cooling","Whole-grain","Low-oil","Seasonal","Balanced","Colorful","Quick","Family","Weekday","Weekend","Mini","Power","Classic","Modern","Golden","Zesty","Savory","Mild","Tangy","Nutty","Creamy","Crisp","Simple","Wholesome","Nourishing","Comfort","Energy","Lean","Freshly","Home-style","Mediterranean","Indian","Asian","Mexican","Slow-cooked","High-fiber","Vitamin-rich"];
const discoverySuffixes=["Bowl","Plate","Cup","Salad","Box","Meal","Combo","Starter","Lunch","Dinner","Snack","Rich","Deluxe","Mini","Family","Option","Recipe","Variation","Serving","Style"];
const discoveryCategories=["Indian","Mediterranean","Asian","Mexican","Fruit","Vegetables","Plant-based"];
const discoveryEmojis={Indian:"🥘",Mediterranean:"🥙",Asian:"🍜",Mexican:"🌮",Fruit:"🍎",Vegetables:"🥦","Plant-based":"🌿"};
const discoveryNutrition={Indian:"Fiber and plant protein",Mediterranean:"Healthy fats and vegetables",Asian:"Fresh vegetables and balanced protein",Mexican:"Beans, vegetables and fiber",Fruit:"Naturally sweet and fiber-rich",Vegetables:"Broad range of micronutrients","Plant-based":"Complete plant protein"};
const discoveryCategorySize=10000, discoveryPageSize=24;
let discoveryFilter="All", discoveryPage=1;
function getDiscoveryItem(category,index){
  const seeds=discoverySeeds[category];
  const seedIndex=index%seeds.length;
  const prefixIndex=Math.floor(index/seeds.length)%discoveryPrefixes.length;
  const suffixIndex=Math.floor(index/(seeds.length*discoveryPrefixes.length))%discoverySuffixes.length;
  const base=seeds[seedIndex],prefix=discoveryPrefixes[prefixIndex],suffix=discoverySuffixes[suffixIndex];
  return {
    category,index,base,
    name:`${prefix} ${base} ${suffix}`,
    emoji:discoveryEmojis[category],
    health:80+(index*7%18),
    detail:`${category} exploration option ${index+1} · ${prefix} ${suffix}`,
    nutrition:discoveryNutrition[category]
  };
}
function discoveryCategoriesForFilter(){
  return discoveryFilter==="All"?discoveryCategories:[discoveryFilter];
}
function renderDiscovery(resetPage=false){
  if(resetPage)discoveryPage=1;
  const query=$("discoverSearch").value.trim().toLocaleLowerCase();
  const categories=discoveryCategoriesForFilter();
  const pageStart=(discoveryPage-1)*discoveryPageSize;
  let total=0,items=[];
  for(const category of categories){
    for(let index=0;index<discoveryCategorySize;index++){
      const item=getDiscoveryItem(category,index);
      const searchable=[item.name,item.category,item.base,item.detail,item.nutrition].join(" ").toLocaleLowerCase();
      if(query&&!searchable.includes(query))continue;
      if(total>=pageStart&&items.length<discoveryPageSize)items.push(item);
      total++;
    }
  }
  const pages=Math.max(1,Math.ceil(total/discoveryPageSize));
  if(discoveryPage>pages)discoveryPage=pages;
  $("discoveryResultCount").textContent=`${total.toLocaleString()} ${total===1?"option":"options"}`;
  $("discoveryCards").innerHTML=items.length?items.map(item=>`
    <article class="discovery-card" data-discovery="${escapeHtml(item.category)}|${item.index}">
      <span class="discovery-card-emoji">${item.emoji}</span>
      <div><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.detail)} · ${escapeHtml(item.nutrition)}</small></div>
      <span class="health-score">${item.health}<small>HEALTH SCORE</small></span>
    </article>`).join(""):`<div class="discovery-empty">No exact match yet. Try “Indian”, “fruit”, “Asian” or clear your search.</div>`;
  $("discoveryPagination").classList.toggle("hidden",total<=discoveryPageSize);
  $("discoveryPageText").textContent=`Page ${discoveryPage} of ${pages.toLocaleString()}`;
  $("discoveryPrevious").disabled=discoveryPage<=1;
  $("discoveryNext").disabled=discoveryPage>=pages;
}
$("discoverFilters").onclick=e=>{
  const button=e.target.closest("[data-filter]");
  if(!button)return;
  discoveryFilter=button.dataset.filter;
  $("discoverFilters").querySelectorAll("button").forEach(item=>item.classList.toggle("active",item===button));
  renderDiscovery(true);
};
$("discoverSearchBtn").onclick=()=>renderDiscovery(true);
$("discoverSearch").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();renderDiscovery(true)}};
$("surpriseDish").onclick=()=>{
  const category=discoveryFilter==="All"?discoveryCategories[Math.floor(Math.random()*discoveryCategories.length)]:discoveryFilter;
  const item=getDiscoveryItem(category,Math.floor(Math.random()*discoveryCategorySize));
  discoveryFilter=category;$("discoverSearch").value=item.base;
  $("discoverFilters").querySelectorAll("button").forEach(button=>button.classList.toggle("active",button.dataset.filter===category));
  renderDiscovery(true);
  toast(`Try ${item.name} — ${item.nutrition}.`);
};
$("discoveryCards").onclick=e=>{
  const card=e.target.closest("[data-discovery]");
  if(!card)return;
  const [category,index]=card.dataset.discovery.split("|");
  const item=getDiscoveryItem(category,Number(index));
  $("foodQuery").value=item.base;
  $("scanner").scrollIntoView({behavior:"smooth"});
  toast(`${item.base} selected — search the nutrition catalog.`);
};
$("discoveryPrevious").onclick=()=>{if(discoveryPage>1){discoveryPage--;renderDiscovery()}};
$("discoveryNext").onclick=()=>{discoveryPage++;renderDiscovery()};
const worldSphere=$("worldSphere");
worldSphere.addEventListener("pointermove",e=>{
  const rect=worldSphere.getBoundingClientRect();
  const x=(e.clientX-rect.left)/rect.width-.5;
  const y=(e.clientY-rect.top)/rect.height-.5;
  worldSphere.style.animation="none";
  worldSphere.style.transform=`translateY(-5px) rotateY(${x*28}deg) rotateX(${y*-22}deg)`;
});
worldSphere.addEventListener("pointerleave",()=>{
  worldSphere.style.transform="";
  worldSphere.style.animation="";
});

let planProfile=null, selectedPlan="balanced";
const planStyles={
  balanced:{label:"Balanced",note:"Steady daily energy with a broad mix of foods.",adjustment:0,proteinFactor:1.2},
  loss:{label:"Weight loss",note:"A moderate calorie reduction with filling fiber and protein.",adjustment:-350,proteinFactor:1.35},
  gain:{label:"Muscle gain",note:"A small calorie surplus and higher protein for active routines.",adjustment:250,proteinFactor:1.55},
  flexible:{label:"Flexible / cheat",note:"Keep your usual target and reserve one planned treat meal.",adjustment:0,proteinFactor:1.2}
};
const planMeals={
  vegetarian:{
    breakfast:["Oats with milk","Fruit, nuts and cinnamon"],
    lunch:["Dal or rajma","Rice or roti, salad and curd"],
    snack:["Fruit and yogurt","A small handful of nuts"],
    dinner:["Paneer or tofu","Vegetables, roti and soup"],
    treat:["One planned favorite meal","Keep the portion mindful and return to the plan next meal"]
  },
  vegan:{
    breakfast:["Oats with soy milk","Berries, seeds and banana"],
    lunch:["Chickpea or lentil bowl","Whole grains, vegetables and tahini"],
    snack:["Fruit and roasted chana","A small handful of nuts"],
    dinner:["Tofu or tempeh","Vegetables, quinoa and herbs"],
    treat:["One planned favorite meal","Choose the portion you enjoy and keep the rest of the day balanced"]
  },
  "non-veg":{
    breakfast:["Eggs and oats","Fruit or a slice of whole-grain toast"],
    lunch:["Grilled chicken or fish","Rice or roti, vegetables and salad"],
    snack:["Yogurt and fruit","A small handful of nuts"],
    dinner:["Lean chicken, fish or eggs","Vegetables, soup and whole grains"],
    treat:["One planned favorite meal","Enjoy it intentionally and resume your regular routine next meal"]
  }
};
function loadPlanProfile(){
  try{
    const saved=JSON.parse(localStorage.getItem("nutriscan-plan-profile")||"null");
    if(!saved)return;
    ["planHeight","planWeight","planAge","planSex","planActivity","planPreference"].forEach(id=>{
      if(saved[id]!=null)$(id).value=saved[id];
    });
    const height=Number(saved.planHeight),weight=Number(saved.planWeight),age=Number(saved.planAge);
    const activity=Number(saved.planActivity),sex=saved.planSex;
    if([height,weight,age,activity].every(Number.isFinite)){
      const bmr=10*weight+6.25*height-5*age+(sex==="male"?5:-161);
      planProfile={...saved,height,weight,age,activity,preference:saved.planPreference||"vegetarian",maintenance:Math.round(bmr*activity),bmi:weight/((height/100)**2)};
      renderPlan();
    }
  }catch(error){console.error("Could not restore plan profile:",error)}
}
function planMealRows(preference,style){
  const meals=planMeals[preference]||planMeals.vegetarian;
  const rows=[
    ["Breakfast",...meals.breakfast],
    ["Lunch",...meals.lunch],
    ["Snack",...meals.snack],
    ["Dinner",...meals.dinner]
  ];
  if(style==="flexible")rows.push(["Planned treat",...meals.treat]);
  if(style==="gain")rows[1][1]="Protein-rich "+rows[1][1].toLocaleLowerCase();
  if(style==="loss")rows[2][1]="Fresh fruit or vegetable snack";
  return rows;
}
function renderPlan(){
  if(!planProfile)return;
  const style=planStyles[selectedPlan];
  const target=Math.max(1200,Math.round((planProfile.maintenance+style.adjustment)/10)*10);
  const protein=Math.round(planProfile.weight*style.proteinFactor);
  const hydration=Math.round(planProfile.weight*0.033*10)/10;
  const bmi=planProfile.bmi;
  const bmiLabel=bmi<18.5?"Below reference range":bmi<25?"Within common reference range":bmi<30?"Above common reference range":"Well above common reference range";
  const rows=planMealRows(planProfile.preference,selectedPlan);
  $("planOutput").innerHTML=`
    <div class="plan-summary">
      <div class="plan-stat"><span>BMI ESTIMATE</span><strong>${bmi.toFixed(1)}</strong><small>${bmiLabel}</small></div>
      <div class="plan-stat"><span>DAILY ENERGY</span><strong>${target.toLocaleString()}<small> kcal</small></strong><small>Estimated target</small></div>
      <div class="plan-stat"><span>PROTEIN TARGET</span><strong>${protein}<small> g</small></strong><small>General guide</small></div>
      <div class="plan-stat"><span>WATER GUIDE</span><strong>${hydration}<small> L</small></strong><small>Adjust for climate/activity</small></div>
    </div>
    <div class="plan-tabs" id="planTabs">
      ${Object.entries(planStyles).map(([key,item])=>`<button type="button" data-plan="${key}" class="${key===selectedPlan?"active":""}">${item.label}</button>`).join("")}
    </div>
    <article class="plan-option">
      <div class="plan-option-head"><h3>${style.label} sample day</h3><span>${target.toLocaleString()} kcal target</span></div>
      <p>${style.note} This is a flexible template; adjust portions to your hunger, schedule and clinician guidance.</p>
      <div class="plan-meals">${rows.map(([time,title,detail])=>`
        <div class="plan-meal"><span>${escapeHtml(time.toUpperCase())}</span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(detail)}</small></div>`).join("")}</div>
      <div class="plan-tips"><span>½ plate vegetables</span><span>¼ protein</span><span>¼ whole grains</span><span>Water with meals</span></div>
      ${selectedPlan==="flexible"?'<p class="plan-warning">A planned treat is not a “cheat” from progress. It is a portion-aware option within a flexible routine.</p>':""}
    </article>`;
}
$("planForm").onsubmit=e=>{
  e.preventDefault();
  const height=Number($("planHeight").value),weight=Number($("planWeight").value),age=Number($("planAge").value);
  if(!Number.isFinite(height)||!Number.isFinite(weight)||!Number.isFinite(age)||height<120||height>230||weight<35||weight>300||age<14||age>100){
    toast("Enter realistic height, weight and age values.");
    return;
  }
  const sex=$("planSex").value,activity=Number($("planActivity").value),preference=$("planPreference").value;
  const bmr=10*weight+6.25*height-5*age+(sex==="male"?5:-161);
  const maintenance=Math.round(bmr*activity);
  const profile={planHeight:height,planWeight:weight,planAge:age,planSex:sex,planActivity:String(activity),planPreference:preference,height,weight,age,activity,preference,maintenance,bmi:weight/((height/100)**2)};
  planProfile=profile;
  try{localStorage.setItem("nutriscan-plan-profile",JSON.stringify(profile))}catch(error){console.error("Could not save plan profile:",error)}
  selectedPlan="balanced";
  renderPlan();
  toast("Personalized plan created.");
};
$("planOutput").onclick=e=>{
  const button=e.target.closest("[data-plan]");
  if(!button)return;
  selectedPlan=button.dataset.plan;
  renderPlan();
};

async function loadStats(){
  try{
    const stats=await api("/api/stats");
    $("goalText").textContent=`${stats.caloriesPercent}% of ${stats.goals.calories.toLocaleString()} kcal`;
    $("goalBar").style.width=Math.min(100,stats.caloriesPercent)+"%";
    $("streakValue").textContent=`${stats.streak} ${stats.streak===1?"day":"days"}`;
    $("streakNote").textContent=stats.streak?"Keep your rhythm going":"Save a meal to begin";
    $("averageValue").textContent=`${stats.averageCalories.toLocaleString()} kcal`;
    $("proteinGoalValue").textContent=`${Math.min(999,stats.proteinPercent)}%`;
    $("proteinGoalNote").textContent=`of ${stats.goals.protein} g daily goal`;
    $("dashboardCalories").innerHTML=`${stats.today.calories.toLocaleString()} <small>kcal</small>`;
    $("dashboardProtein").innerHTML=`${stats.today.protein.toFixed(1)} <small>g</small>`;
    $("dashboardMeals").textContent=stats.today.meals;
    $("dashboardStreak").innerHTML=`${stats.streak} <small>${stats.streak===1?"day":"days"}</small>`;
    const percent=Math.min(100,stats.caloriesPercent);
    $("mobileDailyRing").style.setProperty("--daily-progress",`${percent*3.6}deg`);
    $("mobileDailyPercent").textContent=`${percent}%`;
    $("mobileDailyCalories").textContent=`${stats.today.calories.toLocaleString()} kcal today`;
    $("mobileDailyTip").textContent=stats.today.meals
      ? (percent<60?"A balanced meal next will keep your day on track.":percent<100?"You are building a steady nutrition rhythm.":"Daily goal reached — keep portions mindful.")
      : "Start with a balanced meal to build your daily rhythm.";
    $("weeklyMeals").textContent=`${stats.weeklyMeals} ${stats.weeklyMeals===1?"meal":"meals"}`;
    $("peakDay").textContent=`Peak: ${stats.highestDay.label} · ${stats.highestDay.calories} kcal`;
    const max=Math.max(...stats.week.map(day=>day.calories),1);
    $("chartBars").innerHTML=stats.week.map(day=>`
      <div class="chart-column" title="${day.date}: ${day.calories} kcal">
        <span>${day.calories?day.calories:""}</span>
        <div><i style="height:${Math.max(day.calories?12:3,day.calories/max*100)}%"></i></div>
        <small>${day.label}</small>
      </div>`).join("");
  }catch(e){toast(e.message)}
}

$("editGoals").onclick=async()=>{
  try{
    const goals=await api("/api/goals");
    $("calorieGoal").value=goals.calories;
    $("proteinGoal").value=goals.protein;
    $("goalDialog").showModal();
  }catch(e){toast(e.message)}
};
$("closeGoals").onclick=()=>$("goalDialog").close();
$("goalForm").onsubmit=async e=>{
  e.preventDefault();
  try{
    await api("/api/goals",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({calories:$("calorieGoal").value,protein:$("proteinGoal").value})});
    $("goalDialog").close();
    await loadStats();
    toast("Daily targets updated.");
  }catch(err){toast(err.message)}
};

function initMap(){if(!window.L){$("map").innerHTML="Map library could not load. Check your internet connection.";return}map=L.map("map").setView([23.0225,72.5714],12);L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:"© OpenStreetMap"}).addTo(map)}
function distance(a,b,c,d){const R=6371,rad=x=>x*Math.PI/180,dl=rad(c-a),dn=rad(d-b);return 2*R*Math.asin(Math.sqrt(Math.sin(dl/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(dn/2)**2))}
let placeFilter="all";
function updateGoogleMapsLink(){
  const labels={all:"cafes restaurants shops",cafe:"cafes",restaurant:"restaurants",shop:"fresh food shops"};
  $("openGoogleMaps").href=`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${labels[placeFilter]||labels.all} near me`)}`;
}
$("placeFilters").onclick=e=>{
  const button=e.target.closest("[data-place]");
  if(!button)return;
  placeFilter=button.dataset.place;
  $("placeFilters").querySelectorAll("button").forEach(item=>item.classList.toggle("active",item===button));
  updateGoogleMapsLink();
};
updateGoogleMapsLink();

let installPrompt=null;
window.addEventListener("beforeinstallprompt",event=>{
  event.preventDefault();
  installPrompt=event;
  $("installApp").classList.remove("hidden");
});
$("installApp").onclick=async()=>{
  if(!installPrompt){toast("Use your browser menu to install NutriScan.");return}
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt=null;
  $("installApp").classList.add("hidden");
};
window.addEventListener("appinstalled",()=>{$("installApp").classList.add("hidden");toast("NutriScan app installed.")});
if("serviceWorker" in navigator)navigator.serviceWorker.register("/service-worker.js").catch(error=>console.error("App offline support could not be enabled:",error));

$("locateBtn").onclick=()=>{if(!navigator.geolocation){toast("Geolocation is not supported.");return}const b=$("locateBtn");b.disabled=true;b.textContent="Finding…";navigator.geolocation.getCurrentPosition(async pos=>{const {latitude:lat,longitude:lon}=pos.coords;map.setView([lat,lon],14);L.circleMarker([lat,lon],{radius:8,color:"#243c2b",fillColor:"#c5f36b",fillOpacity:1}).addTo(map).bindPopup("Your approximate location").openPopup();$("locationStatus").textContent="Showing food places around your location.";try{const d=await api(`/api/nearby?lat=${lat}&lon=${lon}&radius=3500&type=${placeFilter}`);markers.forEach(m=>map.removeLayer(m));markers=[];d.places.forEach(p=>{const m=L.marker([p.lat,p.lon]).addTo(map).bindPopup(`<b>${escapeHtml(p.name)}</b><br>${escapeHtml(p.type)} ${p.cuisine?"· "+escapeHtml(p.cuisine):""}`);markers.push(m)});const sorted=d.places.map(p=>({...p,km:distance(lat,lon,p.lat,p.lon)})).sort((a,b)=>a.km-b.km);$("placeList").innerHTML=sorted.length?sorted.slice(0,25).map(p=>`<div class="place-card" data-lat="${p.lat}" data-lon="${p.lon}"><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(p.type)} · ${p.km.toFixed(1)} km away</small><div class="place-card-actions"><a href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}" target="_self" data-map-link>Directions ↗</a><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.name)}&query_place_id=" target="_self" data-map-link>View on Maps ↗</a></div></div>`).join(""):"<div class='place-placeholder'>No mapped food places found nearby. Try a wider area.</div>";$("placeList").onclick=e=>{if(e.target.closest("[data-map-link]"))return;const c=e.target.closest("[data-lat]");if(c){map.setView([Number(c.dataset.lat),Number(c.dataset.lon)],17);markers.find(m=>{const ll=m.getLatLng();return ll.lat===Number(c.dataset.lat)&&ll.lng===Number(c.dataset.lon)})?.openPopup()}};toast(`Found ${sorted.length} mapped places.`)}catch(e){$("locationStatus").textContent=e.message;toast(e.message)}finally{b.disabled=false;b.textContent="Find near me ↗"}},err=>{b.disabled=false;b.textContent="Find near me ↗";$("locationStatus").textContent=err.message;toast("Please allow location access in your browser.")},{enableHighAccuracy:false,timeout:12000})};
(async()=>{initMap();renderMealBuilder();renderDiscovery();loadPlanProfile();loadAccount();loadHistory();loadStats();try{const h=await api("/api/health");$("apiStatus").textContent=`${h.catalogEntries.toLocaleString()} foods ready`;$("discoverCatalogCount").textContent="70,000 options";updateCatalogCategoryCounts(h.categories||{},h.catalogEntries);if(!h.photoAI)$("apiStatus").title="Add GEMINI_API_KEY to enable photo recognition."}catch{$("apiStatus").textContent="API offline"}})();
