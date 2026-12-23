// Generates supabase/seed.sql from the original NEFPIXEL catalog and the 69-wilaya dataset.
// The generated SQL is the single source of truth for demo/store data.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { catalogExtra, categoryCopy, categoryUses } from "./catalog-extra.mjs";
import { algeriaCatalog } from "./catalog-algeria.mjs";
import { algeriaBrands2, algeriaCatalog2 } from "./catalog-algeria-2.mjs";
import { legalPages, buyingGuides } from "./content-seed.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const regions = JSON.parse(
  fs.readFileSync(path.join(__dirname, "data/regions.json"), "utf8"),
);

const q = (v) => `'${String(v).replace(/'/g, "''")}'`;
const j = (v) => `${q(JSON.stringify(v))}::jsonb`;
const arr = (values) =>
  values.length ? `array[${values.map(q).join(", ")}]::text[]` : "'{}'::text[]";
const uid = (prefix, n) =>
  `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const categoryId = (i) => uid("1", i + 1);
const brandId = (i) => uid("2", i + 1);
const productId = (i) => uid("3", i + 1);
const customerId = (i) => uid("4", i + 1);
const orderId = (i) => uid("5", i + 1);
const promoId = (i) => uid("6", i + 1);
const reviewId = (i) => uid("7", i + 1);
const slideId = (i) => uid("8", i + 1);

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------
const categories = [
  ["pc-gamer", "PC Gamer", "Gaming PCs", "حواسيب الألعاب", "pc", "/0.webp", true],
  ["pc-portables", "PC Portables", "Laptops", "حواسيب محمولة", "laptop", "/1.webp", true],
  ["cartes-graphiques", "Cartes graphiques", "Graphics cards", "بطاقات الرسوميات", "gpu", "/2.webp", true],
  ["ecrans", "Écrans", "Monitors", "الشاشات", "monitor", "/3.webp", true],
  ["casques", "Casques", "Headsets", "سماعات الرأس", "headset", "/4.webp", true],
  ["claviers", "Claviers", "Keyboards", "لوحات المفاتيح", "keyboard", "/5.webp", true],
  ["processeurs", "Processeurs", "Processors", "المعالجات", "cpu", "/6.webp", true],
  ["cartes-meres", "Cartes mères", "Motherboards", "اللوحات الأم", "motherboard", "/7.webp", false],
  ["memoire-ram", "Mémoire RAM", "Memory", "الذاكرة", "ram", "/8.webp", false],
  ["stockage-ssd", "Stockage SSD", "SSD storage", "التخزين", "ssd", "/9.webp", false],
  ["alimentations", "Alimentations", "Power supplies", "مزودات الطاقة", "psu", "/10.webp", false],
  ["boitiers", "Boîtiers", "Cases", "الصناديق", "case", "/11.webp", false],
  ["refroidissement", "Refroidissement", "Cooling", "التبريد", "cooling", "/12.webp", false],
  ["reseau", "Réseau", "Networking", "الشبكات", "network", "/13.webp", false],
  ["souris", "Souris", "Mice", "الفأرات", "mouse", "/15.webp", false],
  ["onduleurs", "Onduleurs & protection", "Power protection", "مزودات الطاقة والحماية", "power", "/16.webp", false],
  ["accessoires", "Accessoires", "Accessories", "الملحقات", "accessory", "/17.webp", false],
];

const brands = [
  "ASUS", "MSI", "AMD", "Corsair", "Logitech", "Samsung", "HyperX", "NEFPIXEL", "TP-Link",
  "Attack Shark", "Hybrook", "Matos", "Redragon", "Razer", "Fantech", "Havit", "Onikuma",
  "Kingston", "Western Digital", "Gigabyte", "AOC", "Cooler Master", "NZXT", "Lian Li",
  "Thermalright", "SteelSeries", "JBL", "Dell", "HP", "Lenovo", "Xiaomi", "Apple",
  // December 2026 expansion — Algeria best sellers
  "Acer", "Intel", "ASRock", "LG", "Aula", "A4Tech", "Crucial", "DeepCool", "Arctic", "Ugreen",
  "Anker", "Baseus", "Lexar", "APC", "Eaton", "Legrand", "TeamGroup", "Fifine",
  // December 2026 second expansion — more Algeria best-seller brands
  ...algeriaBrands2,
];
const brandIndex = (name) => brands.indexOf(name);
const slugify = (s) =>
  s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const useMap = ["gaming", "creative", "work"];
const rawProducts = [
  [0, "NEFPIXEL", "Vortex X", 349900, 389900, "Ryzen 7 7800X3D|RTX 5070 Ti|32 GB DDR5|SSD NVMe 2 TB|850 W", [0, 1],
    ["Jouez en 1440p et diffusez vos parties sans changer de machine. Le refroidissement liquide libère de la place autour du processeur.",
     "Play at 1440p and stream from the same system. Liquid cooling frees up space around the processor.",
     "العب بدقة 1440p وبث من نفس الجهاز. يترك التبريد المائي مساحة إضافية حول المعالج."], 9, 0],
  [1, "ASUS", "ROG Strix G16", 289000, 315000, "Core i7-14650HX|RTX 4060|16 GB DDR5|16″ 165 Hz|SSD 1 TB", [0, 2],
    ["Du campus à la compétition, emportez un écran fluide de 16 pouces.",
     "Take a smooth 16-inch display from class to competition.",
     "شاشة سلسة مقاس 16 بوصة للدراسة والمنافسة."], 9, 1],
  [2, "MSI", "GeForce RTX 5070", 158000, 0, "12 GB GDDR7|DLSS 4|PCIe 5.0|250 W", [0, 1],
    ["Passez au ray tracing ou accélérez vos rendus 3D.",
     "Explore ray tracing or accelerate 3D renders.",
     "استمتع بتتبع الأشعة أو سرّع التصيير ثلاثي الأبعاد."], 9, 2],
  [3, "MSI", "MAG 27CQ6F", 65900, 74900, "27″ QHD|180 Hz|Rapid VA|1500R", [0, 2],
    ["Plus de place pour vos fenêtres et des mouvements nets en jeu.",
     "Room for more windows and clear motion in games.",
     "مساحة أكبر للنوافذ وحركة واضحة في الألعاب."], 9, 3],
  [4, "HyperX", "Cloud III Wireless", 28900, 0, "2.4 GHz|53 mm|USB-C", [0, 2],
    ["Gardez le contact avec votre équipe grâce au micro détachable.",
     "Stay close to your team with a detachable mic.",
     "تواصل مع فريقك بميكروفون قابل للفصل."], 9, 4],
  [5, "Logitech", "G Pro X TKL", 24900, 0, "AZERTY|RGB|LIGHTSPEED", [0, 2],
    ["Un format compact pour libérer de la place pour la souris.",
     "A compact layout with more space for your mouse.",
     "تصميم مدمج يتيح مساحة أكبر للفأرة."], 9, 5],
  [6, "AMD", "Ryzen 7 7800X3D", 78900, 88900, "AM5|8C / 16T|5 GHz|96 MB L3", [0, 1],
    ["Un grand cache pour les jeux de simulation exigeants.",
     "High cache capacity for demanding simulators.",
     "ذاكرة مخبأة كبيرة لألعاب المحاكاة."], 9, 6],
  [7, "ASUS", "TUF B650-PLUS WiFi", 48900, 0, "AM5|ATX|DDR5|Wi-Fi 6", [0, 1],
    ["Une base évolutive pour votre prochain PC Ryzen.",
     "A flexible foundation for your next Ryzen PC.",
     "أساس قابل للتطوير لجهاز Ryzen القادم."], 9, 7],
  [8, "Corsair", "Vengeance RGB", 19900, 22900, "2 × 16 GB|DDR5|6000 MT/s", [0, 1, 2],
    ["Montez vos vidéos tout en gardant vos applications ouvertes.",
     "Edit video without closing your other apps.",
     "حرر الفيديو مع إبقاء تطبيقاتك مفتوحة."], 9, 8],
  [9, "Samsung", "990 PRO", 21900, 0, "1 TB|NVMe|PCIe 4.0", [0, 1, 2],
    ["Réduisez les temps de chargement de vos projets.",
     "Spend less time waiting for projects to load.",
     "قلل وقت تحميل مشاريعك."], 9, 9],
  [10, "Corsair", "RM850e", 25900, 0, "850 W|ATX 3.1|80 PLUS Gold", [0, 1],
    ["Ne branchez que les câbles dont vous avez besoin.",
     "Connect only the cables you need.",
     "استخدم فقط الكابلات التي تحتاجها."], 9, 10],
  [11, "Corsair", "4000D Airflow", 17900, 0, "ATX|453 × 230 × 466 mm|USB-C", [0, 1],
    ["Une façade perforée pour laisser entrer l’air frais.",
     "A mesh front panel draws in fresh air.",
     "واجهة شبكية لدخول الهواء البارد."], 9, 11],
  [12, "Corsair", "H100 RGB", 19900, 0, "240 mm|2 × 120 mm|AM5", [0, 1],
    ["Évacuez la chaleur du processeur vers le haut du boîtier.",
     "Move heat away from the CPU to the top of your case.",
     "انقل حرارة المعالج إلى أعلى الصندوق."], 9, 12],
  [13, "TP-Link", "Archer AX55", 16900, 0, "Wi-Fi 6|AX3000|Gigabit", [0, 2],
    ["Partagez le réseau entre votre bureau et votre salon.",
     "Share your network across your office and living room.",
     "شارك الشبكة بين المكتب وغرفة المعيشة."], 0, 13],
  [14, "NEFPIXEL", "Frost S", 219900, 0, "Ryzen 5 7600|RTX 5060|32 GB DDR5|SSD NVMe 1 TB|650 W", [0, 2],
    ["Une configuration blanche pensée pour le jeu en Full HD.",
     "An all-white system built for Full HD gaming.",
     "تجميعة بيضاء للألعاب بدقة Full HD."], 9, 0],
  [15, "Logitech", "G Pro X Superlight", 20500, 23900, "HERO 25K|63 g|LIGHTSPEED", [0, 2],
    ["Changez de direction sans sentir le poids du câble.",
     "Change direction without cable drag.",
     "غيّر الاتجاه دون مقاومة الكابل."], 9, 14],
  // -------------------------------------------------------------------------
  // Algeria-market favourites (Attack Shark, Hybrook, Matos, Redragon, …)
  // -------------------------------------------------------------------------
  [16, "Attack Shark", "X3 Pro", 6900, 8500, "PAW3395|49 g|2.4 GHz · BT", [0, 2],
    ["Une souris ultra-légère pour les longues sessions FPS.",
     "An ultralight mouse for long FPS sessions.",
     "فأرة خفيفة جداً لجلسات FPS الطويلة."], 26, 14, "/15.webp"],
  [17, "Attack Shark", "K86 Pro", 11900, 13900, "87 touches|Hot-swap|Tri-mode", [0, 2],
    ["Clavier compact à switchs interchangeables et triple connexion.",
     "Compact keyboard with hot-swappable switches and tri-mode connection.",
     "لوحة مفاتيح مدمجة بمفاتيح قابلة للتبديل واتصال ثلاثي."], 18, 5, "/5.webp"],
  [18, "Attack Shark", "L50 Pro", 8900, 0, "2.4 GHz|50 mm|USB-C", [0, 2],
    ["Casque sans fil léger avec micro détachable.",
     "Lightweight wireless headset with detachable mic.",
     "سماعة لاسلكية خفيفة بميكروفون قابل للفصل."], 21, 4, "/4.webp"],
  [19, "Hybrook", "HB-650 Bronze", 10900, 0, "650 W|80+ Bronze|120 mm", [0, 1],
    ["Une alimentation fiable pour votre première configuration gaming.",
     "A dependable PSU for your first gaming build.",
     "مزود طاقة موثوق لتجميعة الألعاب الأولى."], 15, 10, "/10.webp"],
  [20, "Matos", "MK-1 TKL", 9900, 0, "TKL|RGB|AZERTY", [0, 2],
    ["Clavier TKL AZERTY avec rétroéclairage RGB.",
     "AZERTY TKL keyboard with RGB backlighting.",
     "لوحة مفاتيح TKL بأزرار AZERTY وإضاءة RGB."], 20, 5, "/5.webp"],
  [21, "Matos", "M-Edge Pro", 5900, 7900, "8000 DPI|RGB|6 boutons", [0, 2],
    ["Souris réactive et confortable pour le jeu et le bureau.",
     "Responsive, comfortable mouse for gaming and office work.",
     "فأرة سريعة ومريحة للألعاب والعمل."], 24, 14, "/15.webp"],
  [22, "Redragon", "Kumara K552", 8900, 0, "TKL|Switchs rouges|RGB", [0, 2],
    ["Le classique TKL mécanique au meilleur rapport qualité-prix.",
     "The classic mechanical TKL at a great price.",
     "لوحة المفاتيح الميكانيكية الكلاسيكية بأفضل قيمة."], 22, 5, "/5.webp"],
  [23, "Redragon", "Cobra M711", 4900, 0, "10000 DPI|8 boutons|RGB", [0, 2],
    ["Souris gamer abordable avec capteur précis.",
     "Affordable gaming mouse with an accurate sensor.",
     "فأرة ألعاب بسعر مناسب بمستشعر دقيق."], 30, 14, "/15.webp"],
  [24, "Razer", "DeathAdder Essential", 9900, 0, "6400 DPI|5 boutons|Ergonomique", [0, 2],
    ["La forme ergonomique iconique de Razer.",
     "Razer’s iconic ergonomic shape.",
     "الشكل المريح الشهير من Razer."], 18, 14, "/15.webp"],
  [25, "Fantech", "Aria Rift MH88", 7900, 0, "2.4 GHz|50 mm|RGB", [0, 2],
    ["Casque sans fil confortable avec son spatial.",
     "Comfortable wireless headset with spatial audio.",
     "سماعة لاسلكية مريحة بصوت محيطي."], 19, 4, "/4.webp"],
  [26, "Havit", "HV-H2002d", 6900, 0, "7.1 virtuel|50 mm|USB", [0, 2],
    ["Son surround 7.1 pour l’immersion en jeu.",
     "7.1 surround sound for immersive gaming.",
     "صوت محيطي 7.1 لتجربة ألعاب غامرة."], 23, 4, "/4.webp"],
  [27, "Onikuma", "K19 RGB", 8200, 0, "2.4 GHz|RGB|Micro antibruit", [0, 2],
    ["Casque gaming lumineux avec micro antibruit.",
     "Glowing gaming headset with noise-cancelling mic.",
     "سماعة ألعاب بإضاءة وميكروفون عازل للضوضاء."], 16, 4, "/4.webp"],
  [28, "Kingston", "NV3 1 TB", 16900, 0, "1 TB|NVMe|PCIe 4.0", [0, 1, 2],
    ["Un SSD rapide pour accélérer Windows et vos jeux.",
     "A fast SSD to speed up Windows and your games.",
     "قرص SSD سريع لتسريع ويندوز وألعابك."], 28, 9, "/9.webp"],
  [29, "Kingston", "Fury Beast 16 GB", 13900, 0, "16 GB|DDR5|5600 MT/s", [0, 1, 2],
    ["Mémoire DDR5 fiable pour les configurations AM5 et Intel.",
     "Reliable DDR5 memory for AM5 and Intel builds.",
     "ذاكرة DDR5 موثوقة لتجميعات AM5 وIntel."], 25, 8, "/8.webp"],
  [30, "Western Digital", "Black SN770 1 TB", 19900, 0, "1 TB|NVMe|PCIe 4.0", [0, 1, 2],
    ["SSD NVMe performant pour le jeu et la création.",
     "High-performance NVMe SSD for gaming and creation.",
     "قرص NVMe عالي الأداء للألعاب والإبداع."], 20, 9, "/9.webp"],
  [31, "Gigabyte", "GeForce RTX 4060 Eagle OC", 69900, 74900, "8 GB GDDR6|DLSS 3|Triple ventilateur", [0, 1],
    ["Une RTX 4060 fraîche et silencieuse pour le 1080p.",
     "A cool, quiet RTX 4060 for 1080p gaming.",
     "بطاقة RTX 4060 باردة وهادئة للألعاب بدقة 1080p."], 10, 2, "/2.webp"],
  [32, "Gigabyte", "B650M DS3H", 36900, 0, "AM5|mATX|DDR5|2.5G", [0, 1],
    ["Carte mère AM5 compacte et complète.",
     "A compact, well-equipped AM5 motherboard.",
     "لوحة أم AM5 مدمجة ومتكاملة."], 14, 7, "/7.webp"],
  [33, "AOC", "24G4 180 Hz", 27900, 0, "24″ IPS|180 Hz|1 ms", [0, 2],
    ["Écran IPS rapide pour le jeu compétitif.",
     "Fast IPS monitor for competitive gaming.",
     "شاشة IPS سريعة للألعاب التنافسية."], 15, 3, "/3.webp"],
  [34, "Cooler Master", "MWE 650 V2", 14900, 0, "650 W|80+ Bronze|120 mm", [0, 1],
    ["Alimentation stable et silencieuse pour configurations gaming.",
     "Stable, quiet power supply for gaming builds.",
     "مزود طاقة مستقر وهادئ لتجميعات الألعاب."], 17, 10, "/10.webp"],
  [35, "Cooler Master", "MasterLiquid 240L", 18900, 0, "240 mm|ARGB|AM5 · LGA1700", [0, 1],
    ["Refroidissement liquide abordable avec éclairage ARGB.",
     "Affordable liquid cooling with ARGB lighting.",
     "تبريد سائل بأسعار مناسبة مع إضاءة ARGB."], 12, 12, "/12.webp"],
  [36, "NZXT", "H5 Flow", 19900, 0, "ATX|2 ventilateurs|USB-C", [0, 1],
    ["Boîtier au design épuré avec un excellent flux d’air.",
     "Clean design case with excellent airflow.",
     "صندوق بتصميم أنيق وتدفق هواء ممتاز."], 11, 11, "/11.webp"],
  [37, "Lian Li", "Lancool 216", 24900, 0, "ATX|2 × 160 mm|USB-C", [0, 1],
    ["Boîtier spacieux et très bien ventilé.",
     "Spacious case with outstanding ventilation.",
     "صندوق واسع وتهوية ممتازة."], 9, 11, "/11.webp"],
  [38, "Thermalright", "Peerless Assassin 120 SE", 8900, 0, "Double tour|6 caloducs|ARGB", [0, 1],
    ["Un ventirad redoutablement efficace à petit prix.",
     "A remarkably efficient air cooler at a low price.",
     "مبرد هوائي فعال جداً بسعر منخفض."], 19, 12, "/12.webp"],
  [39, "SteelSeries", "Arctis Nova 1", 14900, 0, "Filaire|40 mm|Micro rétractable", [0, 2],
    ["Casque léger avec son clair et micro rétractable.",
     "Lightweight headset with clear sound and retractable mic.",
     "سماعة خفيفة بصوت واضح وميكروفون قابل للسحب."], 16, 4, "/4.webp"],
  [40, "JBL", "Quantum 100", 9900, 0, "Filaire|40 mm|Micro détachable", [0, 2],
    ["Le son JBL pour vos parties sur PC et console.",
     "JBL sound for PC and console sessions.",
     "صوت JBL لجلساتك على الحاسوب والأجهزة."], 18, 4, "/4.webp"],
  [41, "Dell", "G15 5530", 249900, 269900, "Core i5-13450HX|RTX 4050|16 GB|512 GB", [0, 1, 2],
    ["Portable gaming robuste avec écran 120 Hz.",
     "Sturdy gaming laptop with a 120 Hz display.",
     "حاسوب محمول قوي للألعاب بشاشة 120 هرتز."], 7, 1, "/1.webp"],
  [42, "HP", "Victus 15", 189900, 0, "Ryzen 5 7535HS|RTX 2050|16 GB|512 GB", [0, 1, 2],
    ["Un portable polyvalent pour les études et le jeu.",
     "A versatile laptop for study and gaming.",
     "حاسوب محمول متعدد الاستخدامات للدراسة والألعاب."], 8, 1, "/1.webp"],
  [43, "Lenovo", "LOQ 15", 219900, 239900, "Core i7-13650HX|RTX 4060|16 GB|512 GB", [0, 1],
    ["Puissance RTX 4060 dans un châssis sobre.",
     "RTX 4060 power in a clean chassis.",
     "قوة RTX 4060 في هيكل أنيق."], 8, 1, "/1.webp"],
  [44, "Xiaomi", "A24i 100 Hz", 17900, 0, "23.8″ IPS|100 Hz|HDMI", [0, 2],
    ["Écran fin et fluide pour le bureau et le jeu.",
     "Slim, smooth monitor for work and play.",
     "شاشة نحيفة وسلسة للعمل والألعاب."], 20, 3, "/3.webp"],
  [45, "Apple", "MacBook Air M2 13″", 259900, 279900, "Puce M2|8 GB|256 GB SSD|13,6″", [1, 2],
    ["Léger, silencieux et autonome toute la journée.",
     "Light, silent and all-day battery life.",
     "خفيف وهادئ وبطارية تدوم طوال اليوم."], 6, 1, "/1.webp"],
];

const featuredIds = new Set([2, 0, 1, 3, 6, 15, 4, 14, 16, 31, 45]);
const newIds = new Set([14, 1, 2, 5, 8, 9, 7, 12, 16, 19, 20, 22, 28, 31, 34, 39]);

const products = rawProducts.map(([id, brand, name, price, old, spec, uses, desc, stock, cat]) => ({
  id,
  brand,
  name,
  price,
  old,
  spec: spec.split("|"),
  uses: uses.map((u) => useMap[u]),
  desc: { fr: desc[0], en: desc[1], ar: desc[2] },
  baseStock: stock,
  category: cat,
  sku: `NP-${String(1001 + id)}`,
  slug: slugify(`${brand}-${name}`),
  image: `/p/${id}.webp`,
  warranty: cat === 0 ? 24 : 12,
}));

// Extra catalog: every brand receives many additional real products. Descriptions
// are generated from category templates so the catalog stays consistent.
const extraStartId = Math.max(...products.map((p) => p.id)) + 1;
const extraProducts = catalogExtra.map(([brand, name, cat, price, old, spec, stock], i) => {
  const copy = categoryCopy[cat];
  if (!copy) throw new Error(`Unknown category ${cat} for ${brand} ${name}`);
  if (!brands.includes(brand)) throw new Error(`Unknown brand ${brand}`);
  const id = extraStartId + i;
  return {
    id,
    brand,
    name,
    price,
    old,
    spec: spec.split("|"),
    uses: categoryUses[cat].map((u) => useMap[u]),
    desc: { fr: copy.fr, en: copy.en, ar: copy.ar },
    baseStock: stock ?? 10,
    category: cat,
    sku: `NP-${String(1001 + id)}`,
    slug: slugify(`${brand}-${name}`),
    image: `/p/${id}.webp`,
    warranty: cat === 0 ? 24 : 12,
  };
});
products.push(...extraProducts);

// Algeria-market expansion (December 2026): more laptops, components, power protection
// and everyday accessories that local shoppers ask for most.
const algeriaStartId = extraStartId + catalogExtra.length;
const algeriaProducts = algeriaCatalog.map(([brand, name, cat, price, old, spec, stock], i) => {
  const copy = categoryCopy[cat];
  if (!copy) throw new Error(`Unknown category ${cat} for ${brand} ${name}`);
  if (!brands.includes(brand)) throw new Error(`Unknown brand ${brand}`);
  const id = algeriaStartId + i;
  return {
    id,
    brand,
    name,
    price,
    old,
    spec: spec.split("|"),
    uses: categoryUses[cat].map((u) => useMap[u]),
    desc: { fr: copy.fr, en: copy.en, ar: copy.ar },
    baseStock: stock ?? 10,
    category: cat,
    sku: `NP-${String(1001 + id)}`,
    slug: slugify(`${brand} ${name}`),
    image: `/p/${id}.webp`,
    warranty: cat === 0 ? 24 : 12,
  };
});
products.push(...algeriaProducts);

// Second Algeria expansion (December 2026): 50 more brands popular in Algeria and
// more models in every category (GPUs, laptops, monitors, peripherals, storage, UPS…).
const algeria2StartId = algeriaStartId + algeriaCatalog.length;
const algeria2Products = algeriaCatalog2.map(([brand, name, cat, price, old, spec, stock], i) => {
  const copy = categoryCopy[cat];
  if (!copy) throw new Error(`Unknown category ${cat} for ${brand} ${name}`);
  if (!brands.includes(brand)) throw new Error(`Unknown brand ${brand}`);
  const id = algeria2StartId + i;
  return {
    id,
    brand,
    name,
    price,
    old,
    spec: spec.split("|"),
    uses: categoryUses[cat].map((u) => useMap[u]),
    desc: { fr: copy.fr, en: copy.en, ar: copy.ar },
    baseStock: stock ?? 10,
    category: cat,
    sku: `NP-${String(1001 + id)}`,
    slug: slugify(`${brand} ${name}`),
    image: `/p/${id}.webp`,
    warranty: cat === 0 ? 24 : 12,
  };
});
products.push(...algeria2Products);
const featuredNames = new Set([
  "Nova RTX 4060", "Nitro V 15", "F75", "Back-UPS BX650CI", "P3 Plus 1 TB", "Ryzen 5 5600",
  "Pulse Radeon RX 9060 XT 16 GB", "MagicBook X16 2025", "MOBIUZ EX2710Q", "R1280T", "Barracuda 1 TB",
]);
const newNames = new Set([
  "Nova RTX 4060", "Nitro V 15", "F75", "Back-UPS BX650CI", "MacBook Air M4 13″", "Ryzen 5 7500F", "Liquid Freezer III 240",
  "Vortex Pro RTX 5070", "GeForce RTX 5060 Infinity 2", "MagicBook Pro 16", "MateBook 14 2024",
  "Evnia 24M2N3200", "AK820 Pro", "V1 Max", "FX240 PRO", "UT1000EG",
  "Ripjaws S5 32 GB DDR5", "AX3000",
]);

// Guard rails: SKUs and slugs must be unique, otherwise Postgres upserts break.
const seenSku = new Set();
const seenSlug = new Set();
for (const p of products) {
  if (seenSku.has(p.sku)) throw new Error(`Duplicate SKU ${p.sku}`);
  if (seenSlug.has(p.slug)) throw new Error(`Duplicate slug ${p.slug} (${p.brand} ${p.name})`);
  seenSku.add(p.sku);
  seenSlug.add(p.slug);
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------
const specialRates = {
  "16": { home: 500, relay: 300, days: [1, 3] },
  "09": { home: 600, relay: 400, days: [2, 4] },
  "31": { home: 800, relay: 500, days: [2, 5] },
  "25": { home: 800, relay: 500, days: [2, 5] },
};
const wilayas = regions.map((r, i) => {
  const rate = specialRates[r.code] ?? { home: 1000, relay: null, days: [3, 7] };
  return {
    code: r.code,
    fr: r.names[0],
    ar: r.names[1],
    home: rate.home,
    relay: rate.relay,
    days: rate.days,
    sort: i + 1,
  };
});
const cityIdSql = (wilaya, city) =>
  `(select id from public.cities where wilaya_code = ${q(wilaya)} and name_fr = ${q(city)} limit 1)`;
const cityRow = (wilaya, city) => {
  const r = regions.find((x) => x.code === wilaya);
  const c = r?.cities.find((x) => x[0] === city);
  if (!c) throw new Error(`Unknown city ${wilaya}/${city}`);
  return c;
};

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------
const customerSeed = [
  ["Yacine Benali", "0551000101", "yacine.benali@example.dz", "16", "Bab Ezzouar", "Cité 1200 logements, Bt 4, Bab Ezzouar", "vip", ["Gamer", "Repeat buyer"], "Prefers high-end GPUs and fast delivery.", 58],
  ["Amira Haddad", "0662000202", "amira.haddad@example.dz", "31", "Bir El Djir", "12 Rue des Oliviers, Bir El Djir", "active", ["Creator"], "Buys laptops and peripherals for her studio.", 49],
  ["Mohamed Lamine Saidi", "0770000303", "ml.saidi@example.dz", "19", "Setif", "Cité Yahiaoui, Bt B, Setif", "active", ["Student"], "First custom build. Interested in AM5 bundles.", 31],
  ["Lina Cherif", "0553000404", "lina.cherif@example.dz", "25", "Constantine", "24 Avenue Aouati Mostefa, Constantine", "vip", ["Gamer", "Bundle buyer"], "Returning customer, always asks for express delivery.", 38],
  ["Karim Boudiaf", "0664000505", "karim.boudiaf@example.dz", "09", "Boufarik", "Rue de la Gare, Boufarik", "active", [], "Upgrading an older AM4 setup.", 29],
  ["Sarah Mansouri", "0775000606", "sarah.mansouri@example.dz", "23", "El Bouni", "Cité 500 logements, El Bouni", "active", ["Laptop"], "Bought a laptop for university.", 26],
  ["Islam Meziane", "0556000707", "islam.meziane@example.dz", "15", "Tizi-Ouzou", "Nouvelle ville, Tizi-Ouzou", "active", ["Gamer"], "Prefers WhatsApp updates.", 22],
  ["Nour El Houda Belkacem", "0667000808", "nour.belkacem@example.dz", "06", "Akbou", "Quartier Ihaddaden, Akbou", "active", ["Creator"], "Editing and streaming setup.", 16],
  ["Riad Bouzid", "0558000909", "riad.bouzid@example.dz", "16", "Alger Centre", "18 Rue Didouche Mourad, Alger Centre", "active", ["Custom PC"], "Asked about a white Frost build.", 25],
  ["Meriem Zerrouki", "0669001010", "meriem.zerrouki@example.dz", "42", "Bou Ismail", "Route nationale 11, Bou Ismail", "inactive", ["Win-back"], "No order in the last 30 days. Follow up with an accessory offer.", 52],
  ["Anis Khelifi", "0771001111", "anis.khelifi@example.dz", "05", "Batna", "Cité Kechida, Batna", "active", ["Gamer"], "Ordered a Frost S during the launch week.", 8],
  ["Selma Ait Ali", "0552001212", "selma.aitaili@example.dz", "06", "Bejaia", "Rue de la Liberté, Bejaia", "active", ["Peripherals"], "Bought monitor and keyboard for home office.", 35],
];
const customers = customerSeed.map(([name, phone, email, wilaya, city, address, status, tags, notes, daysAgo], i) => ({
  id: customerId(i),
  name, phone, email, wilaya, city, address, status, tags, notes, daysAgo,
  cityId: cityIdSql(wilaya, city),
}));

// ---------------------------------------------------------------------------
// Promotions
// ---------------------------------------------------------------------------
const promos = [
  {
    id: promoId(0), code: "WELCOME5", name: "Welcome 5%", description: "5% off orders above 50,000 DZD.",
    type: "percent", value: 5, min: 50000, maxUses: 500, scope: "all", categoryId: null, productId: null,
    startsAt: "now() - interval '60 days'", endsAt: "now() + interval '90 days'",
  },
  {
    id: promoId(1), code: "FROST25", name: "Frost S launch offer", description: "25,000 DZD off the NEFPIXEL Frost S.",
    type: "fixed", value: 25000, min: 200000, maxUses: 50, scope: "product", categoryId: null, productId: productId(14),
    startsAt: "now() - interval '15 days'", endsAt: "now() + interval '45 days'",
  },
];

// ---------------------------------------------------------------------------
// Sample orders
// ---------------------------------------------------------------------------
const rawOrders = [
  { c: 0, days: 45, status: "delivered", pay: "paid", method: "cod", delivery: "home", items: [[0, 1], [3, 1], [4, 1]] },
  { c: 1, days: 40, status: "delivered", pay: "paid", method: "cod", delivery: "home", items: [[1, 1], [5, 1]] },
  { c: 3, days: 35, status: "delivered", pay: "paid", method: "cod", delivery: "relay", items: [[14, 1], [3, 1]] },
  { c: 2, days: 30, status: "delivered", pay: "paid", method: "cod", delivery: "home", items: [[6, 1], [7, 1], [8, 1]] },
  { c: 4, days: 27, status: "delivered", pay: "paid", method: "cod", delivery: "relay", items: [[2, 1], [10, 1]] },
  { c: 5, days: 24, status: "delivered", pay: "paid", method: "cod", delivery: "home", items: [[1, 1]] },
  { c: 8, days: 20, status: "delivered", pay: "paid", method: "cod", delivery: "home", items: [[0, 1], [11, 1], [12, 1]], promo: 0 },
  { c: 0, days: 17, status: "delivered", pay: "paid", method: "cod", delivery: "home", items: [[15, 1], [4, 1]] },
  { c: 7, days: 14, status: "delivered", pay: "paid", method: "cod", delivery: "home", items: [[6, 1], [9, 1]] },
  { c: 3, days: 11, status: "delivered", pay: "paid", method: "cod", delivery: "relay", items: [[2, 1], [10, 1]], promo: 0 },
  { c: 1, days: 8, status: "delivered", pay: "paid", method: "cod", delivery: "home", items: [[9, 1], [8, 1]] },
  { c: 10, days: 6, status: "shipped", pay: "unpaid", method: "cod", delivery: "home", items: [[14, 1]] },
  { c: 6, days: 4, status: "shipped", pay: "paid", method: "cod", delivery: "home", items: [[1, 1], [4, 1]] },
  { c: 11, days: 3, status: "processing", pay: "unpaid", method: "cod", delivery: "home", items: [[3, 1], [5, 1]] },
  { c: 2, days: 2, status: "confirmed", pay: "unpaid", method: "cod", delivery: "home", items: [[15, 1], [5, 1]] },
  { c: 4, days: 1, status: "pending", pay: "unpaid", method: "cod", delivery: "home", items: [[0, 1]] },
  { c: 5, days: 1, status: "cancelled", pay: "unpaid", method: "cod", delivery: "home", items: [[2, 1]] },
  { c: 8, days: 0.3, status: "pending", pay: "unpaid", method: "cod", delivery: "home", items: [[7, 1], [8, 1], [9, 1]] },
  { c: 9, days: 50, status: "delivered", pay: "paid", method: "cod", delivery: "home", items: [[5, 1]] },
  { c: 11, days: 33, status: "delivered", pay: "paid", method: "cod", delivery: "home", items: [[4, 1], [9, 1]] },
];
const statusRank = { pending: 0, confirmed: 1, processing: 2, shipped: 3, delivered: 4 };
const netOrder = (o) => !["cancelled", "returned"].includes(o.status);

const orders = rawOrders.map((o, i) => {
  const customer = customers[o.c];
  const wilaya = wilayas.find((w) => w.code === customer.wilaya);
  const lines = o.items.map(([pid, qty]) => {
    const p = products.find((x) => x.id === pid);
    return {
      productId: productId(pid), name: p.name, sku: p.sku, brand: p.brand, image: `/p/${pid}.webp`,
      unit: p.price, qty, total: p.price * qty, specs: p.spec, category: p.category, pid,
    };
  });
  const subtotal = lines.reduce((s, l) => s + l.total, 0);
  let discount = 0;
  const promo = o.promo !== undefined ? promos[o.promo] : null;
  if (promo) {
    const eligible = promo.scope === "product"
      ? lines.filter((l) => l.productId === promo.productId).reduce((s, l) => s + l.total, 0)
      : subtotal;
    discount = promo.type === "percent" ? Math.round(eligible * promo.value) / 100 : Math.min(promo.value, eligible);
  }
  const fee = o.delivery === "relay" ? wilaya.relay : wilaya.home;
  const total = Math.round((subtotal - discount + fee) * 100) / 100;
  return {
    ...o, index: i, number: `NP-2611-${10001 + i}`, customer, wilaya, city: customer.city,
    lines, subtotal, discount, fee, total, promo: promo?.code ?? null, promoId: promo?.id ?? null,
    address: customer.address, payment: o.pay, paymentMethod: o.method,
  };
});
const promoUses = (id) => orders.filter((o) => o.promoId === id).length;

// Stock ledger consistency: opening stock = current stock + units sold through active orders.
const soldUnits = new Map();
for (const o of orders) {
  if (!netOrder(o)) continue;
  for (const l of o.lines) soldUnits.set(l.pid, (soldUnits.get(l.pid) ?? 0) + l.qty);
}
const openingStock = (p) => p.baseStock + (soldUnits.get(p.id) ?? 0);

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------
const reviewSeed = [
  [0, "Yacine B.", 5, "Silencieux et très rapide", "Montage impeccable, aucun bruit en jeu. La RTX 5070 Ti tient largement le 1440p.", "approved", true, 12],
  [0, "Lina C.", 5, "Parfait pour le streaming", "Je diffuse sans ralentissement. Les températures restent basses même après trois heures.", "approved", true, 8],
  [1, "Amira H.", 4, "Excellent écran, un peu de bruit", "Très bon portable pour le montage. Les ventilateurs se font entendre en mode turbo.", "approved", true, 14],
  [2, "Karim B.", 5, "Le bon compromis", "DLSS 4 change vraiment l'expérience. Installation simple dans mon boîtier.", "approved", false, 9],
  [3, "Selma A.", 5, "Très belle image", "180 Hz et dalle QHD : confortable pour travailler et jouer.", "approved", true, 11],
  [4, "Islam M.", 4, "Micro clair", "Autonomie solide et micro détachable pratique pour les appels.", "approved", true, 6],
  [6, "Mohamed L.", 5, "Meilleur CPU pour le jeu", "Le 7800X3D est impressionnant en simulation.", "approved", true, 10],
  [14, "Anis K.", 5, "Superbe config blanche", "Frost S est propre, bien câblé et prêt à jouer.", "approved", true, 5],
  [8, "Nour B.", 4, "Bonne réactivité", "Le RGB est discret et la stabilité est parfaite avec Expo/XMP.", "approved", false, 7],
  [9, "Riad B.", 5, "Chargements instantanés", "Le 990 PRO a transformé les temps de démarrage de mes projets.", "approved", true, 4],
  [15, "Yacine B.", 5, "Légère et précise", "Rien à redire, la Superlight est un vrai plaisir.", "pending", false, 1],
  [2, "Nour B.", 4, "Très satisfaite", "Bon rapport performance/prix, hâte de tester plus de jeux.", "pending", false, 0.5],
];
const reviews = reviewSeed.map(([pid, author, rating, title, body, status, verified, days], i) => ({
  id: reviewId(i), productId: productId(pid), author, rating, title, body, status, verified, days,
}));

// ---------------------------------------------------------------------------
// CRM interactions & newsletter
// ---------------------------------------------------------------------------
const interactions = [
  [0, "call", "Delivery preference", "Confirmed home delivery and asked for a call before dispatch.", 6],
  [0, "note", "VIP follow-up", "Interested in the RTX 5070 Ti upgrade. Offer a bundle with the 990 PRO.", 3],
  [1, "whatsapp", "Studio setup", "Shared monitor and keyboard recommendations for her editing desk.", 5],
  [3, "note", "Bundle buyer", "Happy with Frost S. Candidate for a monitor cross-sell.", 9],
  [8, "email", "Custom build question", "Asked about white cable sleeves for the 4000D Airflow build.", 2],
  [9, "call", "Win-back", "No answer. Try again next week with an accessory promotion.", 4],
  [10, "support", "Order NP-2611-10012", "Customer asked for the tracking number. Shared courier reference.", 1],
];
const subscribers = [
  ["yacine.benali@example.dz", "fr", "footer", 40],
  ["amira.haddad@example.dz", "fr", "footer", 32],
  ["nour.belkacem@example.dz", "ar", "footer", 18],
  ["riad.bouzid@example.dz", "en", "checkout", 12],
  ["selma.aitaili@example.dz", "fr", "footer", 9],
  ["anis.khelifi@example.dz", "fr", "footer", 4],
  ["meriem.zerrouki@example.dz", "fr", "footer", 21],
];

// ---------------------------------------------------------------------------
// Emit SQL
// ---------------------------------------------------------------------------
const out = [];
out.push("-- NEFPIXEL seed data. Generated by scripts/generate-seed.mjs — do not edit by hand.");
out.push("-- Run after the core migration on a fresh database.");
out.push("begin;");
out.push("");

out.push("-- Categories");
out.push("insert into public.categories (id, slug, name, icon, image_url, is_featured, sort_order, is_active) values");
out.push(categories.map(([slug, fr, en, ar, icon, image, featured], i) =>
  `  (${q(categoryId(i))}, ${q(slug)}, ${j({ fr, en, ar })}, ${q(icon)}, ${image ? q(image) : "null"}, ${featured}, ${i + 1}, true)`
).join(",\n") + ";");
out.push("");

out.push("-- Brands");
out.push("insert into public.brands (id, slug, name, sort_order, is_active) values");
out.push(brands.map((name, i) =>
  `  (${q(brandId(i))}, ${q(slugify(name))}, ${q(name)}, ${i + 1}, true)`
).join(",\n") + ";");
out.push("");

out.push("-- Products");
out.push("insert into public.products (id, sku, slug, name, brand_id, category_id, short_description, description, specs, price, compare_at_price, cost_price, stock, low_stock_threshold, image_url, use_cases, status, is_featured, is_new, warranty_months, sort_order) values");
const productRowSql = (p) => {
  const short = { fr: p.spec.slice(0, 3).join(" · "), en: p.spec.slice(0, 3).join(" · "), ar: p.spec.slice(0, 3).join(" · ") };
  const cost = Math.round(p.price * 0.78);
  return `  (${q(productId(p.id))}, ${q(p.sku)}, ${q(p.slug)}, ${q(p.name)}, ${q(brandId(brandIndex(p.brand)))}, ${q(categoryId(p.category))}, ${j(short)}, ${j(p.desc)}, ${j(p.spec)}, ${p.price}, ${p.old || "null"}, ${cost}, ${openingStock(p)}, ${p.id === 13 ? 3 : 5}, ${q(p.image)}, ${arr(p.uses)}, 'active', ${featuredIds.has(p.id) || featuredNames.has(p.name)}, ${newIds.has(p.id) || newNames.has(p.name)}, ${p.warranty}, ${p.id + 1})`;
};
out.push(products.map(productRowSql).join(",\n") + ";");
out.push("");

out.push("-- Delivery wilayas");
out.push("insert into public.wilayas (code, name_fr, name_en, name_ar, home_fee, relay_fee, relay_available, delivery_days_min, delivery_days_max, is_active, sort_order) values");
out.push(wilayas.map((w) =>
  `  (${q(w.code)}, ${q(w.fr)}, ${q(w.fr)}, ${q(w.ar)}, ${w.home}, ${w.relay ?? "null"}, ${w.relay !== null}, ${w.days[0]}, ${w.days[1]}, true, ${w.sort})`
).join(",\n") + ";");
out.push("");

out.push("-- Delivery municipalities");
out.push("insert into public.cities (wilaya_code, name_fr, name_en, name_ar, sort_order) values");
const cityValues = [];
for (const r of regions) {
  r.cities.forEach((c, i) => {
    cityValues.push(`  (${q(r.code)}, ${q(c[0])}, ${q(c[0])}, ${q(c[1])}, ${i + 1})`);
  });
}
out.push(cityValues.join(",\n") + ";");
out.push("");

out.push("-- Store settings");
out.push(`update public.store_settings set
  store_name = 'NEFPIXEL',
  logo_url = '',
  tagline = ${j({ fr: "Build Beyond Limits.", en: "Build Beyond Limits.", ar: "تجاوز الحدود." })},
  contact_email = 'contact@nefpixel.dz', contact_phone = '', whatsapp = '', instagram = '', facebook = '',
  legal_name = 'NEFPIXEL', legal_email = 'contact@nefpixel.dz', legal_phone = '',
  address = 'Alger, Algérie', rc_number = '', nif_number = '', ai_number = '',
  support_hours = 'Sun–Thu · 9:00–18:00', default_lang = 'en',
  currency = 'DZD', free_shipping_threshold = 0,
  cod_enabled = true, cib_enabled = false, edahabia_enabled = false, bank_transfer_enabled = false,
  announcement = ${j({ fr: "Livraison dans les 69 wilayas — paiement à la livraison disponible.", en: "Delivery across all 69 wilayas — cash on delivery available.", ar: "التوصيل إلى 69 ولاية — الدفع عند الاستلام متاح." })},
  announcement_active = true
where id = 1;`);
out.push("");

out.push("-- Promotions");
out.push("insert into public.promotions (id, code, name, description, discount_type, discount_value, min_order_total, max_uses, used_count, starts_at, ends_at, scope, category_id, product_id, status) values");
out.push(promos.map((p) =>
  `  (${q(p.id)}, ${q(p.code)}, ${q(p.name)}, ${q(p.description)}, '${p.type}', ${p.value}, ${p.min}, ${p.maxUses}, ${promoUses(p.id)}, ${p.startsAt}, ${p.endsAt}, '${p.scope}', ${p.categoryId ? q(p.categoryId) : "null"}, ${p.productId ? q(p.productId) : "null"}, 'active')`
).join(",\n") + ";");
out.push("");

out.push("-- Hero slides");
const slides = [
  [0, "NEFPIXEL GAMING", "pink", "/banner.webp"],
  [1, "", "violet", null],
  [3, "", "blue", null],
];
out.push("insert into public.hero_slides (id, product_id, eyebrow, theme, image_url, sort_order, is_active) values");
out.push(slides.map(([pid, eyebrow, theme, image], i) =>
  `  (${q(slideId(i))}, ${q(productId(pid))}, ${q(eyebrow)}, ${q(theme)}, ${image ? q(image) : "null"}, ${i + 1}, true)`
).join(",\n") + ";");
out.push("");

out.push("-- Customers");
out.push("insert into public.customers (id, full_name, phone, email, wilaya_code, city_id, city_name, address, status, tags, notes, created_at, updated_at) values");
out.push(customers.map((c) =>
  `  (${q(c.id)}, ${q(c.name)}, ${q(c.phone)}, ${q(c.email)}, ${q(c.wilaya)}, ${c.cityId}, ${q(c.city)}, ${q(c.address)}, '${c.status}', ${arr(c.tags)}, ${q(c.notes)}, now() - interval '${c.daysAgo} days', now() - interval '${Math.max(0, c.daysAgo - 10)} days')`
).join(",\n") + ";");
out.push("");

out.push("-- Sample orders");
const carriers = ["Yalidine", "ZR Express", "Maystro Delivery", "Ecotrack"];
const customerEventNote = {
  pending: "Order placed. We will contact you to confirm.",
  confirmed: "Your order has been confirmed.",
  processing: "Your order is being prepared.",
  shipped: "Your order has been handed to the delivery partner.",
  delivered: "Your order has been delivered. Thank you for shopping with us.",
  cancelled: "Your order has been cancelled.",
};
for (const o of orders) {
  const created = `now() - interval '${o.days} days'`;
  const rank = statusRank[o.status] ?? -1;
  const shipped = rank >= 3;
  const delivered = rank >= 4;
  const carrier = shipped ? carriers[o.index % carriers.length] : "";
  const tracking = shipped ? `${carrier.split(" ")[0].slice(0, 3).toUpperCase()}-${String(260000 + o.index * 137)}` : "";
  const shippedAt = shipped ? `${created} + interval '24 hours'` : "null";
  const deliveredAt = delivered ? `${created} + interval '32 hours'` : "null";
  out.push(`insert into public.orders (id, order_number, customer_id, customer_name, customer_phone, customer_email, wilaya_code, wilaya_name, city_id, city_name, address, delivery_method, delivery_fee, subtotal, discount_total, total, promo_code, promotion_id, status, payment_method, payment_status, notes, source, carrier, tracking_number, shipped_at, delivered_at, created_at, updated_at) values (${q(orderId(o.index))}, ${q(o.number)}, ${q(o.customer.id)}, ${q(o.customer.name)}, ${q(o.customer.phone)}, ${q(o.customer.email)}, ${q(o.wilaya.code)}, ${q(o.wilaya.fr)}, ${o.customer.cityId}, ${q(o.city)}, ${q(o.address)}, ${q(o.delivery)}, ${o.fee}, ${o.subtotal}, ${o.discount}, ${o.total}, ${o.promo ? q(o.promo) : "null"}, ${o.promoId ? q(o.promoId) : "null"}, '${o.status}', '${o.paymentMethod}', '${o.payment}', '', 'storefront', ${q(carrier)}, ${q(tracking)}, ${shippedAt}, ${deliveredAt}, ${created}, ${created});`);
  out.push(`insert into public.order_items (order_id, product_id, product_name, product_sku, product_brand, image_url, unit_price, quantity, line_total, specs) values`);
  out.push(o.lines.map((l) =>
    `  (${q(orderId(o.index))}, ${q(l.productId)}, ${q(l.name)}, ${q(l.sku)}, ${q(l.brand)}, ${q(l.image)}, ${l.unit}, ${l.qty}, ${l.total}, ${j(l.specs)})`
  ).join(",\n") + ";");
  const events = [["pending", "Order placed via storefront"]];
  if (o.status === "cancelled") events.push(["cancelled", "Cancelled at customer request"]);
  else {
    if (statusRank[o.status] >= 1) events.push(["confirmed", "Order confirmed by the team"]);
    if (statusRank[o.status] >= 2) events.push(["processing", "Packing and quality check"]);
    if (statusRank[o.status] >= 3) events.push(["shipped", "Handed to delivery partner"]);
    if (statusRank[o.status] >= 4) events.push(["delivered", "Delivered to customer"]);
  }
  out.push(`insert into public.order_events (order_id, status, note, customer_note, created_at) values`);
  out.push(events.map(([status, note], idx) =>
    `  (${q(orderId(o.index))}, '${status}', ${q(note)}, ${q(customerEventNote[status] || "")}, ${created} + interval '${idx * 8} hours')`
  ).join(",\n") + ";");
  if (netOrder(o)) {
    out.push(`insert into public.inventory_movements (product_id, delta, reason, note, order_id, created_at) values`);
    out.push(o.lines.map((l) =>
      `  (${q(l.productId)}, ${-l.qty}, 'sale', ${q(`Seed order ${o.number}`)}, ${q(orderId(o.index))}, ${created})`
    ).join(",\n") + ";");
  }
  out.push("");
}

out.push("-- Opening stock includes historical sales; bring on-hand stock to its current value.");
for (const p of products) {
  out.push(`update public.products set stock = ${p.baseStock} where id = ${q(productId(p.id))};`);
}
out.push("");

out.push("-- Reviews");
out.push("insert into public.product_reviews (id, product_id, author_name, rating, title, body, status, is_verified, created_at) values");
out.push(reviews.map((r) =>
  `  (${q(r.id)}, ${q(r.productId)}, ${q(r.author)}, ${r.rating}, ${q(r.title)}, ${q(r.body)}, '${r.status}', ${r.verified}, now() - interval '${r.days} days')`
).join(",\n") + ";");
out.push("");

out.push("-- CRM interactions");
out.push("insert into public.customer_interactions (customer_id, type, subject, body, created_at) values");
out.push(interactions.map(([c, type, subject, body, days]) =>
  `  (${q(customerId(c))}, '${type}', ${q(subject)}, ${q(body)}, now() - interval '${days} days')`
).join(",\n") + ";");
out.push("");

out.push("-- Newsletter subscribers");
out.push("insert into public.newsletter_subscribers (email, locale, source, status, created_at) values");
out.push(subscribers.map(([email, locale, source, days]) =>
  `  (${q(email)}, '${locale}', '${source}', 'subscribed', now() - interval '${days} days')`
).join(",\n") + ";");
out.push("");

out.push("-- Legal pages");
out.push("insert into public.legal_pages (slug, title, summary, body, sort_order, is_active) values");
out.push(legalPages.map((page) =>
  `  (${q(page.slug)}, ${j(page.title)}, ${j(page.summary)}, ${j(page.body)}, ${page.sort}, true)`
).join(",\n") + ";");
out.push("");

out.push("-- Buying guides");
out.push("insert into public.buying_guides (id, title, body, category_id, sort_order, is_active) values");
out.push(buyingGuides.map((guide, i) => {
  const catIndex = categories.findIndex((c) => c[0] === guide.categorySlug);
  if (catIndex < 0) throw new Error(`Unknown guide category ${guide.categorySlug}`);
  return `  (${q(uid("a", i + 1))}, ${j(guide.title)}, ${j(guide.body)}, ${q(categoryId(catIndex))}, ${guide.sort}, true)`;
}).join(",\n") + ";");
out.push("");

out.push("commit;");
out.push("");

const target = path.join(__dirname, "../supabase/seed.sql");
fs.writeFileSync(target, out.join("\n"));
// Catalog manifest consumed by tooling (image pipeline, audits).
const manifest = products.map((p) => ({ id: p.id, brand: p.brand, name: p.name, category: p.category, image: p.image }));
fs.writeFileSync(path.join(__dirname, "data/products.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Wrote ${target} (${out.join("\n").length} bytes), ${products.length} products, ${regions.length} wilayas, ${cityValues.length} cities, ${orders.length} orders.`);

// Optional hosted-DB sync file: upserts the catalog, content and new settings columns
// without touching live stock or owner-edited values.
if (process.argv.includes("--sync")) {
  const cols =
    "(id, sku, slug, name, brand_id, category_id, short_description, description, specs, price, compare_at_price, cost_price, stock, low_stock_threshold, image_url, use_cases, status, is_featured, is_new, warranty_months, sort_order)";
  const updates = [
    "sku = excluded.sku",
    "slug = excluded.slug",
    "name = excluded.name",
    "brand_id = excluded.brand_id",
    "category_id = excluded.category_id",
    "short_description = excluded.short_description",
    "description = excluded.description",
    "specs = excluded.specs",
    "price = excluded.price",
    "compare_at_price = excluded.compare_at_price",
    "cost_price = excluded.cost_price",
    "low_stock_threshold = excluded.low_stock_threshold",
    "image_url = excluded.image_url",
    "use_cases = excluded.use_cases",
    "status = excluded.status",
    "is_featured = excluded.is_featured",
    "is_new = excluded.is_new",
    "warranty_months = excluded.warranty_months",
    "sort_order = excluded.sort_order",
    "updated_at = now()",
  ];
  const lines = [
    "-- NEFPIXEL catalog sync: generated by scripts/generate-seed.mjs --sync",
    "-- Upserts categories, brands, products (keeps live stock), legal pages, guides and new settings columns.",
    "begin;",
    "",
    "-- Categories",
    "insert into public.categories (id, slug, name, icon, image_url, is_featured, sort_order, is_active) values",
    categories.map(([slug, fr, en, ar, icon, image, featured], i) =>
      `  (${q(categoryId(i))}, ${q(slug)}, ${j({ fr, en, ar })}, ${q(icon)}, ${image ? q(image) : "null"}, ${featured}, ${i + 1}, true)`
    ).join(",\n") + " on conflict (id) do update set slug = excluded.slug, name = excluded.name, icon = excluded.icon, image_url = excluded.image_url, is_featured = excluded.is_featured, sort_order = excluded.sort_order, updated_at = now();",
    "",
    "-- Brands",
    "insert into public.brands (id, slug, name, sort_order, is_active) values",
    brands.map((name, i) => `  (${q(brandId(i))}, ${q(slugify(name))}, ${q(name)}, ${i + 1}, true)`).join(",\n") + " on conflict (id) do update set slug = excluded.slug, name = excluded.name, sort_order = excluded.sort_order, updated_at = now();",
    "",
  ];
  const chunk = 50;
  for (let i = 0; i < products.length; i += chunk) {
    const rows = products.slice(i, i + chunk).map(productRowSql).join(",\n");
    lines.push(`insert into public.products ${cols} values\n${rows}\non conflict (id) do update set\n  ${updates.join(",\n  ")};`);
    lines.push("");
  }
  lines.push("update public.order_items oi set image_url = p.image_url from public.products p where p.id = oi.product_id;");
  lines.push("");
  lines.push("-- Legal pages");
  lines.push("insert into public.legal_pages (slug, title, summary, body, sort_order, is_active) values");
  lines.push(legalPages.map((page) =>
    `  (${q(page.slug)}, ${j(page.title)}, ${j(page.summary)}, ${j(page.body)}, ${page.sort}, true)`
  ).join(",\n") + " on conflict (slug) do update set title = excluded.title, summary = excluded.summary, body = excluded.body, sort_order = excluded.sort_order, updated_at = now();");
  lines.push("");
  lines.push("-- Buying guides");
  lines.push("insert into public.buying_guides (id, title, body, category_id, sort_order, is_active) values");
  lines.push(buyingGuides.map((guide, i) => {
    const catIndex = categories.findIndex((c) => c[0] === guide.categorySlug);
    return `  (${q(uid("a", i + 1))}, ${j(guide.title)}, ${j(guide.body)}, ${q(categoryId(catIndex))}, ${guide.sort}, true)`;
  }).join(",\n") + " on conflict (id) do update set title = excluded.title, body = excluded.body, category_id = excluded.category_id, sort_order = excluded.sort_order, updated_at = now();");
  lines.push("");
  lines.push("-- Store identity: fill only empty legal fields so owner edits are preserved.");
  lines.push(`update public.store_settings set
  legal_name = case when legal_name = '' then 'NEFPIXEL' else legal_name end,
  legal_email = case when legal_email = '' then contact_email else legal_email end,
  address = case when address = '' then 'Alger, Algérie' else address end,
  support_hours = case when support_hours = '' then 'Sun–Thu · 9:00–18:00' else support_hours end
where id = 1;`);
  lines.push("");
  lines.push("commit;");
  lines.push("");
  const syncTarget = path.join(__dirname, "../supabase/sync-catalog.sql");
  fs.writeFileSync(syncTarget, lines.join("\n"));
  console.log(`Wrote ${syncTarget} (${products.length} products in ${Math.ceil(products.length / chunk)} chunks)`);
}
