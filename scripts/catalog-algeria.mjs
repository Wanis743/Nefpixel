// Algeria-market best sellers added in the December 2026 expansion.
// Consumed by scripts/generate-seed.mjs.
//
// Entry format: [brand, name, category, price, compareAtPrice, specs, stock?]
// Categories: 0 PC gamer · 1 PC portables · 2 Cartes graphiques · 3 Écrans · 4 Casques
//             5 Claviers · 6 Processeurs · 7 Cartes mères · 8 Mémoire RAM · 9 Stockage SSD
//             10 Alimentations · 11 Boîtiers · 12 Refroidissement · 13 Réseau · 14 Souris
//             15 Onduleurs & protection · 16 Accessoires

export const algeriaCatalog = [
  // ------------------------------------------------------------ PC gamer (0)
  ["NEFPIXEL", "Nova RTX 4060", 0, 219900, 239900, "Ryzen 5 5600|RTX 4060|16 GB DDR4|SSD NVMe 1 TB|650 W", 7],
  ["NEFPIXEL", "Starter GTX 1650", 0, 129900, 0, "Core i3-12100F|GTX 1650|16 GB DDR4|SSD 512 GB|500 W", 10],
  ["NEFPIXEL", "Blaze RX 7600", 0, 189900, 0, "Ryzen 5 7500F|RX 7600|16 GB DDR5|SSD NVMe 1 TB|650 W", 8],
  ["NEFPIXEL", "Titan RTX 4070 Super", 0, 329900, 359900, "Ryzen 7 7700|RTX 4070 Super|32 GB DDR5|SSD NVMe 2 TB|750 W", 5],
  ["NEFPIXEL", "Streamer X", 0, 259900, 0, "Ryzen 7 5700X|RTX 5060|32 GB DDR4|SSD NVMe 1 TB|650 W", 6],
  ["NEFPIXEL", "Office Mini", 0, 64900, 0, "Ryzen 5 5600G|Radeon Vega|8 GB DDR4|SSD 512 GB|450 W", 12],

  // ------------------------------------------------------------ PC portables (1)
  ["Acer", "Nitro V 15", 1, 219900, 239900, "Core i5-13420H|RTX 4050|16 GB DDR5|15,6″ FHD 144 Hz|SSD 512 GB", 9],
  ["Acer", "Aspire 5 A515", 1, 109900, 0, "Core i5-12450H|16 GB|15,6″ FHD|SSD 512 GB", 12],
  ["Acer", "Aspire Lite 15", 1, 84900, 0, "Ryzen 5 5500U|8 GB|15,6″ FHD|SSD 512 GB", 14],
  ["Acer", "Nitro 5 AN515", 1, 289900, 0, "Core i7-13620H|RTX 4060|16 GB|15,6″ FHD 165 Hz|SSD 1 TB", 6],
  ["Acer", "Predator Helios Neo 16", 1, 389900, 0, "Core i7-14700HX|RTX 4070|32 GB|16″ WQXGA 165 Hz|SSD 1 TB", 4],
  ["ASUS", "Vivobook 16", 1, 119900, 0, "Core i5-13500H|16 GB|16″ WUXGA|SSD 512 GB", 11],
  ["ASUS", "Vivobook Go 15", 1, 79900, 0, "Ryzen 5 7520U|8 GB|15,6″ FHD|SSD 512 GB", 15],
  ["MSI", "Thin 15 B12VE", 1, 179900, 0, "Core i5-12450H|RTX 4050|16 GB|15,6″ FHD 144 Hz|SSD 512 GB", 10],
  ["MSI", "Modern 14", 1, 109900, 0, "Core i5-1235U|16 GB|14″ FHD|SSD 512 GB", 11],
  ["MSI", "Katana 15 HX", 1, 309900, 0, "Core i7-14650HX|RTX 4060|16 GB|15,6″ QHD 165 Hz|SSD 1 TB", 5],
  ["Lenovo", "IdeaPad Slim 5 16", 1, 134900, 0, "Ryzen 7 8845HS|16 GB|16″ WUXGA|SSD 512 GB", 10],
  ["Lenovo", "ThinkBook 16 G7", 1, 159900, 0, "Core i5-13420H|16 GB|16″ WUXGA|SSD 512 GB", 9],
  ["Lenovo", "IdeaPad 3 15", 1, 69900, 0, "Ryzen 5 5500U|8 GB|15,6″ FHD|SSD 512 GB", 16],
  ["HP", "250 G9", 1, 74900, 0, "Core i5-1235U|8 GB|15,6″ FHD|SSD 512 GB", 15],
  ["HP", "15s-fq5000", 1, 69900, 0, "Core i5-1235U|8 GB|15,6″ FHD|SSD 512 GB", 14],
  ["HP", "Victus 15 RTX 3050", 1, 159900, 0, "Ryzen 5 7535HS|RTX 3050|16 GB|15,6″ FHD 144 Hz|SSD 512 GB", 9],
  ["Dell", "Vostro 3520", 1, 89900, 0, "Core i5-1235U|16 GB|15,6″ FHD|SSD 512 GB", 10],
  ["Xiaomi", "Redmi Book 14", 1, 119900, 0, "Core i5-12450H|16 GB|14″ FHD+|SSD 512 GB", 10],
  ["Apple", "MacBook Air M4 13″", 1, 289900, 309900, "Puce M4|16 GB|256 GB SSD|13,6″ Liquid Retina", 7],

  // ------------------------------------------------------------ Cartes graphiques (2)
  ["MSI", "GeForce RTX 5060 Ventus 2X OC", 2, 109900, 0, "8 GB GDDR7|DLSS 4|PCIe 5.0|145 W", 8],
  ["ASUS", "Dual GeForce RTX 4060 OC", 2, 79900, 0, "8 GB GDDR6|DLSS 3|PCIe 4.0|Dual", 10],
  ["Gigabyte", "GeForce RTX 3050 6G", 2, 47900, 0, "6 GB GDDR6|DLSS 2|PCIe 4.0", 13],
  ["ASUS", "Dual Radeon RX 7600 V2 OC", 2, 62900, 0, "8 GB GDDR6|RDNA 3|PCIe 4.0|Dual", 10],
  ["Gigabyte", "Radeon RX 7800 XT Gaming OC", 2, 119900, 0, "16 GB GDDR6|RDNA 3|PCIe 4.0|Triple ventilateur", 6],
  ["MSI", "GeForce RTX 4070 Super Ventus 3X", 2, 139900, 0, "12 GB GDDR6X|DLSS 3.5|PCIe 4.0|Triple ventilateur", 6],
  ["ASUS", "Prime GeForce RTX 5070 OC", 2, 169900, 0, "12 GB GDDR7|DLSS 4|PCIe 5.0|Triple ventilateur", 5],
  ["NEFPIXEL", "GeForce RTX 5060 Ti 16 GB", 2, 134900, 0, "16 GB GDDR7|DLSS 4|PCIe 5.0|256 bits", 5],

  // ------------------------------------------------------------ Écrans (3)
  ["Samsung", "Odyssey G5 G55C", 3, 46900, 0, "27″ VA|165 Hz|QHD|1000R", 10],
  ["Samsung", "Odyssey G4 G40B", 3, 28900, 0, "25″ IPS|240 Hz|FHD", 11],
  ["Samsung", "ViewFinity S6 S65UC", 3, 89900, 0, "34″ VA|100 Hz|UWQHD|USB-C 90 W", 5],
  ["LG", "UltraGear 24GN650", 3, 29900, 0, "24″ IPS|144 Hz|FHD|1 ms", 12],
  ["LG", "UltraGear 27GP850", 3, 64900, 0, "27″ Nano IPS|165 Hz|QHD|1 ms", 8],
  ["LG", "UltraWide 29WP500", 3, 39900, 0, "29″ IPS|75 Hz|UW-FHD|HDR10", 9],
  ["LG", "24MR400", 3, 15900, 0, "24″ IPS|100 Hz|FHD|AMD FreeSync", 18],
  ["MSI", "G274QPF E2", 3, 56900, 0, "27″ Rapid IPS|180 Hz|QHD|HDR400", 8],
  ["ASUS", "TUF Gaming VG27AQ3A", 3, 54900, 0, "27″ Fast IPS|180 Hz|QHD|1 ms", 9],
  ["Dell", "S2722QC", 3, 69900, 0, "27″ IPS|60 Hz|4K|USB-C 65 W", 7],
  ["HP", "Series 5 527sw", 3, 26900, 0, "27″ IPS|100 Hz|FHD|Eye Ease", 12],
  ["Xiaomi", "Mini LED G Pro 27i", 3, 89900, 0, "27″ Mini LED|180 Hz|QHD|1152 zones", 5],

  // ------------------------------------------------------------ Casques (4)
  ["Fantech", "MH90 Aria", 4, 5900, 0, "Filaire 3,5 mm|50 mm|RGB", 20],
  ["Havit", "H2008d", 4, 7900, 0, "Filaire USB|7.1 virtuel|LED", 15],
  ["Logitech", "G335", 4, 18900, 0, "Filaire 3,5 mm|40 mm|227 g", 10],
  ["Attack Shark", "X2", 4, 6500, 0, "Filaire USB|50 mm|7.1 virtuel", 19],

  // ------------------------------------------------------------ Claviers (5)
  ["Aula", "F75", 5, 13900, 0, "75 %|Gasket|Hot-swap|Tri-mode|RGB", 15],
  ["Aula", "F99", 5, 15900, 0, "98 %|Gasket|Hot-swap|Tri-mode", 12],
  ["Attack Shark", "K75 Pro", 5, 12900, 0, "75 %|Gasket|Écran|Tri-mode|RGB", 13],
  ["Fantech", "MAXFIT61", 5, 9900, 0, "60 %|Hot-swap|RGB|Filaire", 15],
  ["Corsair", "K65 RGB Mini", 5, 22900, 0, "60 %|Cherry MX|RGB|Filaire", 8],
  ["Logitech", "G213 Prodigy", 5, 11900, 0, "Full size|Membranaire|RGB LIGHTSYNC", 16],
  ["Havit", "KB488L", 5, 4900, 0, "Full size|Membranaire|RGB", 21],
  ["A4Tech", "Bloody B120", 5, 5900, 0, "Full size|Membranaire|Étanche|RGB", 19],
  ["A4Tech", "KR-85", 5, 4200, 0, "Full size|AZERTY|Membranaire", 22],
  ["ASUS", "ROG Strix Scope II 96", 5, 29900, 0, "96 %|ROG NX Snow|Hot-swap|Tri-mode", 6],

  // ------------------------------------------------------------ Processeurs (6)
  ["AMD", "Ryzen 7 5700X", 6, 29900, 0, "AM4|8C / 16T|4,6 GHz|36 MB", 11],
  ["AMD", "Ryzen 7 9800X3D", 6, 119900, 0, "AM5|8C / 16T|5,2 GHz|104 MB 3D V-Cache", 4],
  ["Intel", "Core i3-12100F", 6, 12900, 0, "LGA1700|4C / 8T|4,3 GHz", 18],
  ["Intel", "Core i5-12400F", 6, 19900, 0, "LGA1700|6C / 12T|4,4 GHz", 16],
  ["Intel", "Core i5-13400F", 6, 26900, 0, "LGA1700|10C / 16T|4,6 GHz", 13],
  ["Intel", "Core i5-14400F", 6, 31900, 0, "LGA1700|10C / 16T|4,7 GHz", 11],
  ["Intel", "Core i7-14700K", 6, 69900, 0, "LGA1700|20C / 28T|5,6 GHz", 6],

  // ------------------------------------------------------------ Cartes mères (7)
  ["MSI", "B550M Pro-VDH WiFi", 7, 21900, 0, "AM4|mATX|DDR4|Wi-Fi 5", 14],
  ["MSI", "A520M-A Pro", 7, 10900, 0, "AM4|mATX|DDR4|HDMI", 18],
  ["MSI", "B650M Gaming Plus WiFi", 7, 39900, 0, "AM5|mATX|DDR5|Wi-Fi 6E", 9],
  ["Gigabyte", "B760M DS3H AX", 7, 32900, 0, "LGA1700|mATX|DDR5|Wi-Fi 6E", 10],
  ["Gigabyte", "H610M H V2", 7, 15900, 0, "LGA1700|mATX|DDR4|HDMI", 16],
  ["ASUS", "Prime B760M-K D4", 7, 23900, 0, "LGA1700|mATX|DDR4|PCIe 4.0", 12],
  ["ASUS", "TUF Gaming B760-Plus WiFi D4", 7, 44900, 0, "LGA1700|ATX|DDR4|Wi-Fi 6", 8],
  ["ASRock", "B450M-HDV R4.0", 7, 11900, 0, "AM4|mATX|DDR4|HDMI", 17],
  ["ASRock", "B650M-HDV/M.2", 7, 29900, 0, "AM5|mATX|DDR5|PCIe 4.0", 10],
  ["ASRock", "A620M-HDV/M.2+", 7, 24900, 0, "AM5|mATX|DDR5|PCIe 4.0", 11],

  // ------------------------------------------------------------ Mémoire RAM (8)
  ["Corsair", "Vengeance LPX 16 GB DDR4", 8, 9200, 0, "2 × 8 GB|DDR4|3200 MT/s|CL16", 20],
  ["TeamGroup", "T-Force Vulcan 16 GB DDR5", 8, 13900, 0, "2 × 8 GB|DDR5|5600 MT/s|CL40", 15],
  ["Crucial", "Pro 32 GB DDR5", 8, 24900, 0, "2 × 16 GB|DDR5|5600 MT/s|CL46", 10],
  ["Kingston", "Fury Impact 16 GB SODIMM", 8, 7900, 0, "2 × 8 GB|DDR4|3200 MT/s|Portable", 17],
  ["Lexar", "THOR 16 GB DDR4", 8, 8400, 0, "2 × 8 GB|DDR4|3200 MT/s|RGB", 14],
  ["Corsair", "Vengeance RGB 32 GB DDR5", 8, 28900, 0, "2 × 16 GB|DDR5|6000 MT/s|CL36", 8],
  ["TeamGroup", "T-Force Delta RGB 32 GB", 8, 27900, 0, "2 × 16 GB|DDR5|6000 MT/s|CL38", 8],

  // ------------------------------------------------------------ Stockage SSD (9)
  ["Crucial", "P3 Plus 1 TB", 9, 17900, 0, "1 TB|NVMe|PCIe 4.0|5000 Mo/s", 16],
  ["Crucial", "BX500 480 GB", 9, 7900, 0, "480 GB|SATA|2,5″", 20],
  ["Kingston", "A400 240 GB", 9, 4900, 0, "240 GB|SATA|2,5″|450 Mo/s", 24],
  ["Western Digital", "Green SN350 480 GB", 9, 8500, 0, "480 GB|NVMe|PCIe 3.0|2400 Mo/s", 18],
  ["Samsung", "870 EVO 500 GB", 9, 12900, 0, "500 GB|SATA|2,5″|560 Mo/s", 15],
  ["Lexar", "NM620 512 GB", 9, 9500, 0, "512 GB|NVMe|PCIe 3.0|3500 Mo/s", 17],
  ["TeamGroup", "MP33 1 TB", 9, 15900, 0, "1 TB|NVMe|PCIe 3.0|1800 Mo/s", 14],
  ["Western Digital", "My Passport 1 TB", 9, 14900, 0, "1 TB|HDD portable|USB 3.2|2,5″", 13],

  // ------------------------------------------------------------ Alimentations (10)
  ["Corsair", "CV650", 10, 12900, 0, "650 W|80+ Bronze|120 mm", 15],
  ["MSI", "MAG A750GL PCIE5", 10, 21900, 0, "750 W|80+ Gold|ATX 3.1|PCIe 5.1", 11],
  ["Gigabyte", "P650B", 10, 12500, 0, "650 W|80+ Bronze|120 mm", 14],
  ["DeepCool", "PF650", 10, 11900, 0, "650 W|80+ Bronze|120 mm", 16],
  ["DeepCool", "PK750D", 10, 17900, 0, "750 W|80+ Bronze|ATX 3.0|120 mm", 11],
  ["Cooler Master", "MWE 750 Gold V2", 10, 22900, 0, "750 W|80+ Gold|ATX 3.0|120 mm", 9],

  // ------------------------------------------------------------ Boîtiers (11)
  ["DeepCool", "CH510 Mesh", 11, 14900, 0, "ATX|Ventilation mesh|4 × 120 mm ARGB", 12],
  ["DeepCool", "Matrexx 55 Mesh", 11, 11900, 0, "ATX|Verre trempé|4 × 120 mm", 14],
  ["Redragon", "Wideload GC-804", 11, 10900, 0, "ATX|Verre trempé|3 × 120 mm RGB", 15],
  ["Corsair", "3000D Airflow", 11, 15900, 0, "ATX|2 × 120 mm|Verre trempé", 11],
  ["NZXT", "H6 Flow", 11, 26900, 0, "ATX|Double chambre|3 × 120 mm|Verre panoramique", 7],

  // ------------------------------------------------------------ Refroidissement (12)
  ["DeepCool", "AK400", 12, 6900, 0, "Tour simple|4 caloducs|120 mm|220 W", 20],
  ["DeepCool", "LE520", 12, 14900, 0, "240 mm|ARGB|Pompe 4e génération", 12],
  ["Arctic", "Freezer 34 eSports DUO", 12, 10900, 0, "Double ventilateur|4 caloducs|200 W", 14],
  ["Arctic", "Liquid Freezer III 240", 12, 22900, 0, "240 mm|P12 PWM|VRM ventilé", 9],
  ["Arctic", "MX-4 4 g", 12, 2200, 0, "Pâte thermique|4 g|8,5 W/mK", 30],
  ["Arctic", "MX-6 4 g", 12, 2900, 0, "Pâte thermique|4 g|8,5 W/mK", 26],
  ["Thermalright", "Assassin X 120 R SE", 12, 4500, 0, "Tour simple|4 caloducs|120 mm", 22],
  ["Thermalright", "Frozen Notte 240 ARGB", 12, 15900, 0, "240 mm|ARGB|Infinity mirror", 11],
  ["Thermalright", "TL-C12C-S 3-pack", 12, 4900, 0, "3 × 120 mm|ARGB|PWM|1500 tr/min", 18],

  // ------------------------------------------------------------ Réseau (13)
  ["TP-Link", "Archer AX23", 13, 10900, 0, "Wi-Fi 6|AX1800|4 antennes", 16],
  ["TP-Link", "Deco X10 (2 pack)", 13, 21900, 0, "Wi-Fi 6|Mesh|AX1500|2 unités", 10],
  ["TP-Link", "TL-WN823N", 13, 2900, 0, "Adaptateur USB|Wi-Fi N 300 Mbps", 26],
  ["TP-Link", "RE450", 13, 8900, 0, "Répéteur|Wi-Fi AC1750|Gigabit", 14],
  ["Ugreen", "Adaptateur USB-C Gigabit", 13, 4200, 0, "USB-C vers RJ45|1000 Mbps|Aluminium", 20],
  ["Xiaomi", "Range Extender AC1200", 13, 5900, 0, "Répéteur|Wi-Fi AC1200|2 antennes", 16],

  // ------------------------------------------------------------ Souris (14)
  ["Attack Shark", "R1", 14, 3900, 0, "PAW3311|58 g|Tri-mode|RGB", 26],
  ["Attack Shark", "X6 8K", 14, 9900, 0, "PAW3395|8000 Hz|49 g|Tri-mode", 16],
  ["Fantech", "Helios XD3", 14, 5900, 0, "PAW3327|74 g|RGB", 20],
  ["Havit", "MS931", 14, 4900, 0, "8000 DPI|7 boutons|RGB", 22],
  ["A4Tech", "Bloody A70", 14, 6900, 0, "4000 CPI|8 boutons|Optique", 20],
  ["Ugreen", "Souris sans fil silencieuse", 14, 3200, 0, "2,4 GHz|1600 DPI|Silencieuse", 24],
  ["ASUS", "ROG Keris II Ace", 14, 27900, 0, "AimPoint Pro 42K|54 g|Tri-mode|8K", 6],

  // ------------------------------------------------------------ Onduleurs & protection (15)
  ["APC", "Back-UPS BX650CI", 15, 19900, 0, "650 VA|390 W|4 prises|USB", 14],
  ["APC", "Back-UPS BX1100CI", 15, 29900, 0, "1100 VA|660 W|4 prises|USB", 11],
  ["APC", "Back-UPS Pro BR1500GI", 15, 69900, 0, "1500 VA|900 W|Écran LCD|AVR", 5],
  ["APC", "Easy UPS BV1000I", 15, 25900, 0, "1000 VA|600 W|4 prises", 10],
  ["Eaton", "5E 850i USB", 15, 22900, 0, "850 VA|480 W|4 prises|USB", 10],
  ["Eaton", "5E 1200i USB", 15, 31900, 0, "1200 VA|720 W|4 prises|USB", 8],
  ["Legrand", "Multiprise parafoudre 8 prises", 15, 3900, 0, "8 prises|Parafoudre|2 m|Interrupteur", 26],
  ["Ugreen", "Multiprise parafoudre 6 prises", 15, 4900, 0, "6 prises|3 USB|Parafoudre|2 m", 22],
  ["NEFPIXEL", "Onduleur 1000 VA", 15, 24900, 0, "1000 VA|600 W|4 prises|USB|Écran", 9],

  // ------------------------------------------------------------ Accessoires (16)
  ["Ugreen", "Câble HDMI 2.1 2 m", 16, 2200, 0, "HDMI 2.1|8K 60 Hz|4K 120 Hz|2 m", 34],
  ["Ugreen", "Câble HDMI 2.0 3 m", 16, 1900, 0, "HDMI 2.0|4K 60 Hz|3 m", 34],
  ["Ugreen", "Hub USB-C 6-en-1", 16, 6900, 0, "HDMI 4K|2 × USB 3.0|SD|TF|PD 100 W", 20],
  ["Ugreen", "Chargeur GaN 65 W", 16, 5900, 0, "65 W|2 × USB-C|1 × USB-A|GaN", 22],
  ["Ugreen", "Support portable aluminium", 16, 4200, 0, "Aluminium|Pliable|11–17″", 24],
  ["Ugreen", "Câble USB-C vers USB-C 100 W", 16, 1500, 0, "100 W|2 m|Nylon tressé", 40],
  ["Anker", "PowerCore 20000 mAh", 16, 9900, 0, "20000 mAh|22,5 W|2 USB-A|USB-C", 16],
  ["Anker", "Chargeur Nano 20 W", 16, 2900, 0, "20 W|USB-C|PD|Compact", 28],
  ["Baseus", "Câble USB-C 100 W 2 m", 16, 1800, 0, "100 W|2 m|Nylon tressé", 36],
  ["Baseus", "Station de charge 15 W", 16, 3900, 0, "15 W|Sans fil|Qi|USB-C", 22],
  ["Fifine", "Micro K669B", 16, 9900, 0, "Condensateur USB|Cardioïde|Trépied", 14],
  ["Fifine", "Micro A8", 16, 15900, 0, "Dynamique USB/XLR|RGB|Bras inclus", 8],
  ["Logitech", "Webcam C270 HD", 16, 6900, 0, "720p|30 i/s|Micro intégré", 18],
  ["Havit", "Ventilateur portable HV-F2056", 16, 5900, 0, "3 × 120 mm|5 hauteurs|2 USB", 18],
  ["Redragon", "Tapis P003", 16, 2900, 0, "320 × 260 mm|Surface tissu|Bords cousus", 30],
  ["HyperX", "Tapis Pulsefire Mat", 16, 3900, 0, "900 × 420 mm|Tissu micro-texturé", 20],
];
