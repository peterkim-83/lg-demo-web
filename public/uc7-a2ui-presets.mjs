export const UC7_BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
export const UC7_B2B_CATALOG_ID = 'https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json';
export const UC7_SURFACE_ID = 'lg-b2b-workspace';
export const UC7_CATEGORIES = Object.freeze([
  'Refrigeration',
  'Cooking',
  'Washers & Dryers',
  'Dishwashers'
]);

const INSTALL_RATES_USD = Object.freeze({
  drop_ship: 0,
  standard: 145,
  white_glove: 240
});

const WARRANTY_RATES_USD = Object.freeze({
  standard_1yr: 0,
  pro_3yr: 85,
  pro_5yr: 160
});

const SURVEY_FEE_USD = 250;
const TAX_RATE = 0.0825;
const KWH_RATE_USD = 0.16;

export function makeUc7SvgThumb(sku, category, accent = '#A50034') {
  const safeSku = String(sku || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 18);
  const safeCat = String(category || '').replace(/[^A-Za-z0-9 &/-]/g, '').slice(0, 22);
  const svg = [
    "<svg xmlns='http://www.w3.org/2000/svg' width='320' height='200' viewBox='0 0 320 200'>",
    "<rect width='320' height='200' rx='12' fill='#F8FAFC' stroke='#E2E8F0' stroke-width='2'/>",
    `<rect x='16' y='16' width='68' height='24' rx='12' fill='${accent}'/>`,
    "<text x='50' y='32' text-anchor='middle' fill='#FFFFFF' font-family='Inter,Arial,sans-serif' font-size='11' font-weight='700'>LG B2B</text>",
    `<text x='160' y='105' text-anchor='middle' fill='#0F172A' font-family='JetBrains Mono,monospace' font-size='21' font-weight='700'>${safeSku}</text>`,
    `<text x='160' y='134' text-anchor='middle' fill='#475569' font-family='Inter,Arial,sans-serif' font-size='13'>${safeCat}</text>`,
    '</svg>'
  ].join('');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const PROMO_REBATE_2026 = Object.freeze({
  rebate_id: 901,
  name: 'LG Appliances ThinQ Extended Warranty',
  promo_message: 'Enjoy a 2-Year Limited Warranty at no cost on select LG appliances via the LG ThinQ app.',
  end_date: '12/31/2026',
  url: 'https://assets.skulytics.io/assets/docs/rebate-EZt6hS2DaaKn7b5.pdf'
});

export const UC7_NA_LG_CATALOG = Object.freeze([
  {
    sku: 'LRSXC2306S',
    brand_name: 'LG',
    name: 'LG 23 Cu. Ft. Smart Counter-Depth Side-by-Side Refrigerator',
    category: 'Refrigeration',
    subcategory: 'Refrigerators',
    color: 'PrintProof Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 2199,
    retail_low_usd: 1795,
    retail_source: 'Home Depot',
    width_in: 35.88,
    depth_in: 28.88,
    height_in: 70.5,
    door_open_width_in: 38.88,
    door_open_depth_in: 44.5,
    clearance_text: 'Sides 1/8", Top 1", Back 2"',
    energy_kwh_yr: 420,
    shipping_weight_lbs: 210,
    cubic_feet: 28.0,
    energy_star: true,
    ada_compliant: false,
    primary_image: 'https://assets.skulytics.io/assets/images/LF26C8210S-90551924.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LF26C8210S-90551924.webp',
      'https://assets.skulytics.io/assets/images/LF26C6360S-101948434.webp',
      'https://assets.skulytics.io/assets/images/LF25G8330S-101948384.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LRSXC2306S',
    specs: [
      { section: 'Dimensions', spec: 'Width', value: '35.88 in.' },
      { section: 'Clearances', spec: 'Width (90° Door Open)', value: '38.88 in.' },
      { section: 'Clearances', spec: 'Installation Clearance', value: 'Sides 1/8", Top 1", Back 2"' }
    ],
    features: [
      { feature: '36" Counter-Depth Fit', description: 'Flush 28.88 in. cabinet alignment with tight 1/8 in. side clearance.' },
      { feature: 'ThinQ Commercial Ready', description: 'Proactive remote diagnostics for multi-family properties.' }
    ],
    certifications: ['ENERGY STAR Certified'],
    color_relation: [{ sku: 'LRSXC2306V', color: 'PrintProof Black Stainless' }],
    recommended_packages: [{ name: 'All-Electric Builder Suite', skus: ['CBIH3013BE', 'LDNTH862S'] }],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LRMDS3006D',
    brand_name: 'LG',
    name: 'LG 30 Cu. Ft. Smart 4-Door French Door Refrigerator with Door-in-Door',
    category: 'Refrigeration',
    subcategory: 'Refrigerators',
    color: 'PrintProof Black Stainless Steel',
    built_in: 'No',
    msrp_usd: 3699,
    retail_low_usd: 2799,
    retail_source: "Lowe's",
    width_in: 35.75,
    depth_in: 36.25,
    height_in: 70.25,
    door_open_width_in: 39.25,
    door_open_depth_in: 48.5,
    clearance_text: 'Sides 1/8", Top 1", Back 2"',
    energy_kwh_yr: 695,
    shipping_weight_lbs: 348,
    cubic_feet: 59.8,
    energy_star: true,
    ada_compliant: false,
    primary_image: 'https://assets.skulytics.io/assets/images/LF31S6360S-101948303.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LF31S6360S-101948303.webp',
      'https://assets.skulytics.io/assets/images/LF29S8365S-101948106.webp',
      'https://assets.skulytics.io/assets/images/LF26C8210S-90551924.webp',
      'https://assets.skulytics.io/assets/images/LBNC15231V-105135028.webp',
      'https://assets.skulytics.io/assets/images/LBNC15231V-105135029.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LRMDS3006D',
    specs: [
      { section: 'Dimensions', spec: 'Width', value: '35.75 in.' },
      { section: 'Clearances', spec: 'Installation Clearance', value: 'Sides 1/8", Top 1", Back 2"' },
      { section: 'Media & Rebates', spec: 'Gallery / Docs', value: '16 Assets · 2026 ThinQ Warranty' }
    ],
    features: [
      { feature: 'Full-Convert Drawer', description: '5 temperature zones from chill to freezer for hospitality suites.' },
      { feature: 'Dual Ice Maker with Craft Ice', description: 'Slow-melting Craft Ice plus standard cubed/crushed ice.' }
    ],
    certifications: ['ENERGY STAR Certified'],
    color_relation: [{ sku: 'LRMDS3006S', color: 'PrintProof Stainless Steel' }],
    recommended_packages: [{ name: 'All-Electric Induction & Quiet Dish Suite', skus: ['CBIH3013BE', 'LDNTH862S'] }],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'ADFD5448AT',
    brand_name: 'LG',
    name: 'LG 24" ADA Compliant Top Control Smart Dishwasher with QuadWash',
    category: 'Dishwashers',
    subcategory: 'Dishwashers',
    color: 'PrintProof Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 1049,
    retail_low_usd: 899,
    retail_source: 'AJ Madison',
    width_in: 23.5,
    depth_in: 24.63,
    height_in: 32.0,
    door_open_width_in: 23.75,
    door_open_depth_in: 48.25,
    clearance_text: '24" ADA low-height cabinet opening',
    energy_kwh_yr: 255,
    shipping_weight_lbs: 92,
    cubic_feet: 15.6,
    energy_star: true,
    ada_compliant: true,
    noise_dba: 48,
    primary_image: 'https://assets.skulytics.io/assets/images/LDTH5554S-101948345.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LDTH5554S-101948345.webp',
      'https://assets.skulytics.io/assets/images/LDTH5554D-101948330.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-ADFD5448AT',
    specs: [
      { section: 'Acoustics', spec: 'Noise Level', value: '44 dBA' },
      { section: 'Accessibility', spec: 'ADA Compliant', value: 'Yes (32.0" Height)' }
    ],
    features: [
      { feature: 'ADA Compliant 32" Tub Height', description: 'Meets senior-living and accessible housing counter heights.' },
      { feature: 'QuadWash 4-Arm Spray', description: 'Multi-motion high-pressure spray arms.' }
    ],
    certifications: ['ENERGY STAR Certified', 'ADA Compliant'],
    color_relation: [],
    recommended_packages: [{ name: 'ADA Senior Living Kitchen', skus: ['LRBWS2404S', 'CBIH3013BE'] }],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LDNTH862S',
    brand_name: 'LG',
    name: 'LG 24" 39 dBA Ultra-Quiet Top Control Smart Dishwasher with TrueSteam',
    category: 'Dishwashers',
    subcategory: 'Dishwashers',
    color: 'PrintProof Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 1549,
    retail_low_usd: 1045,
    retail_source: 'Home Depot',
    width_in: 23.75,
    depth_in: 24.63,
    height_in: 33.63,
    door_open_width_in: 23.75,
    door_open_depth_in: 49.25,
    clearance_text: '24" standard cabinet opening',
    energy_kwh_yr: 230,
    shipping_weight_lbs: 104,
    cubic_feet: 16.2,
    energy_star: true,
    ada_compliant: false,
    noise_dba: 39,
    primary_image: 'https://assets.skulytics.io/assets/images/LDPH5554S-101948360.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LDPH5554S-101948360.webp',
      'https://assets.skulytics.io/assets/images/LDPH5554D-101948318.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LDNTH862S',
    specs: [
      { section: 'Acoustics', spec: 'Noise Level', value: '39 dBA (Ultra-Quiet)' },
      { section: 'Dimensions', spec: 'Width', value: '23.75 in.' }
    ],
    features: [
      { feature: '39 dBA Whisper-Quiet Operation', description: 'Ideal for open-plan residential suites and executive lounges.' },
      { feature: 'TrueSteam + Dynamic Heat Dry', description: 'Spot-free sanitization with 1-hour wash & dry cycle.' }
    ],
    certifications: ['ENERGY STAR Certified'],
    color_relation: [{ sku: 'LDNTH862B', color: 'PrintProof Black Stainless' }],
    recommended_packages: [{ name: 'Luxury Quiet Kitchen Suite', skus: ['LRSXC2306S', 'CBIH3013BE'] }],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'CBIH3013BE',
    brand_name: 'LG',
    name: 'LG 30" Smart Built-In Induction Cooktop with SmoothTouch Controls',
    category: 'Cooking',
    subcategory: 'Cooktops',
    color: 'Black Ceramic Glass',
    built_in: 'Yes',
    msrp_usd: 1599,
    retail_low_usd: 1095,
    retail_source: 'Home Depot',
    width_in: 30.69,
    depth_in: 21.69,
    height_in: 3.75,
    door_open_width_in: 30.69,
    door_open_depth_in: 21.69,
    clearance_text: '2" under-counter clearance',
    energy_kwh_yr: 290,
    shipping_weight_lbs: 46,
    cubic_feet: 4.3,
    energy_star: true,
    ada_compliant: true,
    fuel_type: 'Induction',
    primary_image: 'https://assets.skulytics.io/assets/images/CBIH3013BE-90551919.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/CBIH3013BE-90551919.webp',
      'https://assets.skulytics.io/assets/images/CBED2415B-90551921.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-CBIH3013BE',
    specs: [
      { section: 'Dimensions', spec: 'Width', value: '30.69 in.' },
      { section: 'Electrical', spec: 'All-Electric Induction', value: '240V / 40A' }
    ],
    features: [
      { feature: 'All-Electric Induction Precision', description: 'Zero-emission rapid boil supporting municipal electrification mandates.' },
      { feature: 'ADA Front SmoothTouch Controls', description: 'Flush surface simplifies turnover cleaning.' }
    ],
    certifications: ['ENERGY STAR Certified', 'ADA Compliant'],
    color_relation: [],
    recommended_packages: [{ name: 'All-Electric Induction Suite', skus: ['LRSXC2306S', 'LDNTH862S'] }],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'WM9900HSA',
    brand_name: 'LG',
    name: 'LG SIGNATURE 5.8 Cu. Ft. Mega Capacity 29" Front Load Washer',
    category: 'Washers & Dryers',
    subcategory: 'Washers',
    color: 'Brushed Steel',
    built_in: 'No',
    msrp_usd: 2499,
    retail_low_usd: 1895,
    retail_source: 'Best Buy',
    width_in: 29.0,
    depth_in: 33.0,
    height_in: 40.75,
    door_open_width_in: 29.0,
    door_open_depth_in: 56.5,
    clearance_text: 'Sides 1", Top 1", Back 4"',
    energy_kwh_yr: 112,
    shipping_weight_lbs: 235,
    cubic_feet: 31.0,
    energy_star: true,
    ada_compliant: false,
    primary_image: 'https://assets.skulytics.io/assets/images/WM6998HBA-101945333.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/WM6998HBA-101945333.webp',
      'https://assets.skulytics.io/assets/images/WKHC252HBA-101945490.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-WM9900HSA',
    specs: [
      { section: 'Dimensions', spec: 'Width', value: '29.00 in.' },
      { section: 'Capacity', spec: 'Drum Volume', value: '5.8 cu. ft.' }
    ],
    features: [
      { feature: '5.8 Cu. Ft. Heavy-Duty Drum', description: 'Handles commercial bedding and high-volume multi-family turns.' },
      { feature: 'TurboWash Steam', description: 'Deep sanitization with reduced cycle times.' }
    ],
    certifications: ['ENERGY STAR Most Efficient'],
    color_relation: [],
    recommended_packages: [],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'WKHC252HBA',
    brand_name: 'LG',
    name: 'LG 5.0 Cu. Ft. Single Unit Front Load WashTower with Ventless Heat Pump Dryer',
    category: 'Washers & Dryers',
    subcategory: 'Laundry Centers',
    color: 'Black Steel',
    built_in: 'No',
    msrp_usd: 2999,
    retail_low_usd: 2199,
    retail_source: "Lowe's",
    width_in: 27.0,
    depth_in: 32.75,
    height_in: 74.38,
    door_open_width_in: 27.0,
    door_open_depth_in: 54.5,
    clearance_text: 'Ventless Heat Pump Sides 1", Back 4"',
    energy_kwh_yr: 165,
    shipping_weight_lbs: 342,
    cubic_feet: 47.0,
    energy_star: true,
    ada_compliant: false,
    fuel_type: 'Electric',
    venting_type: 'Ventless',
    primary_image: 'https://assets.skulytics.io/assets/images/WKHC252HBA-101945490.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/WKHC252HBA-101945490.webp',
      'https://assets.skulytics.io/assets/images/WKHC252HWA-101945357.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-WKHC252HBA',
    specs: [
      { section: 'Dimensions', spec: 'Width × Height', value: '27.00" × 74.38"' },
      { section: 'Venting', spec: 'Dryer Type', value: 'Ventless Dual Inverter Heat Pump' }
    ],
    features: [
      { feature: 'Zero External Ducting Required', description: 'Ventless Heat Pump Dryer cuts multi-family MEP ducting costs.' },
      { feature: 'Center Control Panel', description: 'Easy-reach single-unit vertical stack.' }
    ],
    certifications: ['ENERGY STAR Most Efficient'],
    color_relation: [{ sku: 'WKHC252HWA', color: 'White' }],
    recommended_packages: [],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'WM1455HWA',
    brand_name: 'LG',
    name: 'LG 24" 2.4 Cu. Ft. Compact Smart Front Load Washer',
    category: 'Washers & Dryers',
    subcategory: 'Washers',
    color: 'White',
    built_in: 'No',
    msrp_usd: 1499,
    retail_low_usd: 1199,
    retail_source: 'AJ Madison',
    width_in: 24.0,
    depth_in: 24.5,
    height_in: 33.5,
    door_open_width_in: 24.0,
    door_open_depth_in: 44.0,
    clearance_text: '24" compact European closet fit',
    energy_kwh_yr: 85,
    shipping_weight_lbs: 162,
    cubic_feet: 19.5,
    energy_star: true,
    ada_compliant: true,
    fuel_type: 'Electric',
    venting_type: 'Ventless',
    primary_image: 'https://assets.skulytics.io/assets/images/WKHC252HWA-101945357.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/WKHC252HWA-101945357.webp',
      'https://assets.skulytics.io/assets/images/WT8400CW-90415646.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-WM1455HWA',
    specs: [
      { section: 'Dimensions', spec: 'Width', value: '24.00 in.' },
      { section: 'Accessibility', spec: 'ADA Compliant', value: 'Yes' }
    ],
    features: [
      { feature: '24-Inch Micro-Unit Footprint', description: 'Fits under-counter alcoves in urban studios and ADUs.' },
      { feature: 'Direct Drive Motor', description: '10-year commercial reliability warranty.' }
    ],
    certifications: ['ENERGY STAR Certified', 'ADA Compliant'],
    color_relation: [],
    recommended_packages: [{ name: 'Compact Studio Pair', skus: ['LRBWS2404S', 'ADFD5448AT'] }],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'DLHC4002W',
    brand_name: 'LG',
    name: 'LG 7.8 Cu. Ft. Mega Capacity Smart Ventless Dual Inverter Heat Pump Dryer',
    category: 'Washers & Dryers',
    subcategory: 'Dryers',
    color: 'White',
    built_in: 'No',
    msrp_usd: 1699,
    retail_low_usd: 1399,
    retail_source: 'Home Depot',
    width_in: 27.0,
    depth_in: 32.5,
    height_in: 39.0,
    door_open_width_in: 27.0,
    door_open_depth_in: 54.0,
    clearance_text: 'Ventless Heat Pump — No Exterior Ducting',
    energy_kwh_yr: 185,
    shipping_weight_lbs: 145,
    cubic_feet: 26.5,
    energy_star: true,
    ada_compliant: false,
    fuel_type: 'Electric',
    venting_type: 'Ventless',
    primary_image: 'https://assets.skulytics.io/assets/images/WKHC252HWA-101945357.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/WKHC252HWA-101945357.webp',
      'https://assets.skulytics.io/assets/images/WKHC252HBA-101945490.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-DLHC4002W',
    specs: [
      { section: 'Venting', spec: 'Dryer Type', value: 'Ventless Dual Inverter Heat Pump' },
      { section: 'Dimensions', spec: 'Width', value: '27.00 in.' }
    ],
    features: [
      { feature: 'Zero Exterior Exhaust Ducts', description: 'Built for historic retrofits and interior core laundry closets.' },
      { feature: 'Dual Inverter Heat Pump', description: 'Cuts drying energy consumption while protecting fabrics.' }
    ],
    certifications: ['ENERGY STAR Most Efficient'],
    color_relation: [{ sku: 'DLHC4002B', color: 'Black Steel' }],
    recommended_packages: [{ name: 'Ventless Stack Pair', skus: ['WM6700HBA'] }],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LRIN6323YE',
    brand_name: 'LG',
    name: 'LG 6.3 Cu. Ft. Smart Induction Freestanding Range with ProBake Convection & Air Fry',
    category: 'Cooking',
    subcategory: 'Ranges',
    color: 'PrintProof Stainless Steel',
    built_in: 'No',
    msrp_usd: 1799,
    retail_low_usd: 1499,
    retail_source: "Lowe's",
    width_in: 30.0,
    depth_in: 28.9,
    height_in: 47.0,
    door_open_width_in: 30.0,
    door_open_depth_in: 48.0,
    clearance_text: '30" standard freestanding opening',
    energy_kwh_yr: 470,
    shipping_weight_lbs: 215,
    cubic_feet: 24.0,
    energy_star: true,
    ada_compliant: false,
    fuel_type: 'Induction',
    primary_image: 'https://assets.skulytics.io/assets/images/LSIL6336FE-101945541.webp',
    galleryImages: ['https://assets.skulytics.io/assets/images/LSIL6336FE-101945541.webp'],
    doc_url: 'https://www.lg.com/us/support/product/lg-LRIN6323YE',
    specs: [
      { section: 'Power', spec: 'Fuel Type', value: 'All-Electric Induction' },
      { section: 'Dimensions', spec: 'Width', value: '30.00 in.' }
    ],
    features: [
      { feature: 'ProBake Convection + Air Fry', description: 'Commercial-grade baking precision without gas piping.' }
    ],
    certifications: ['ENERGY STAR Certified'],
    color_relation: [],
    recommended_packages: [{ name: 'All-Electric Suite', skus: ['LRSXC2306S', 'LDNTH862S'] }],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LSDL6336F',
    brand_name: 'LG',
    name: 'LG 6.3 Cu. Ft. Smart Dual Fuel Slide-In Range with InstaView & ProBake Convection',
    category: 'Cooking',
    subcategory: 'Ranges',
    color: 'PrintProof Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 3299,
    retail_low_usd: 2699,
    retail_source: 'Best Buy',
    width_in: 30.0,
    depth_in: 29.3,
    height_in: 37.25,
    door_open_width_in: 30.0,
    door_open_depth_in: 48.25,
    clearance_text: 'Side Clearance 0" below cooktop',
    energy_kwh_yr: 510,
    shipping_weight_lbs: 242,
    cubic_feet: 24.8,
    energy_star: false,
    ada_compliant: true,
    fuel_type: 'Dual Fuel',
    primary_image: 'https://assets.skulytics.io/assets/images/LSEL6335FE-90551922.webp',
    galleryImages: ['https://assets.skulytics.io/assets/images/LSEL6335FE-90551922.webp'],
    doc_url: 'https://www.lg.com/us/support/product/lg-LSDL6336F',
    specs: [
      { section: 'Power', spec: 'Fuel Type', value: 'Dual Fuel (Gas Cooktop + Electric Oven)' },
      { section: 'Dimensions', spec: 'Width', value: '30.00 in.' }
    ],
    features: [
      { feature: 'Chef Dual Fuel Performance', description: 'High-BTU gas burners paired with true electric convection.' }
    ],
    certifications: ['ADA Compliant'],
    color_relation: [],
    recommended_packages: [],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LRFLS3216S',
    brand_name: 'LG',
    name: 'LG 32 Cu. Ft. Smart Standard-Depth Max French Door Refrigerator',
    category: 'Refrigeration',
    subcategory: 'Refrigerators',
    color: 'PrintProof Stainless Steel',
    built_in: 'No',
    msrp_usd: 3099,
    retail_low_usd: 1899,
    retail_source: 'Home Depot',
    width_in: 35.75,
    depth_in: 36.25,
    height_in: 70.25,
    door_open_width_in: 39.25,
    door_open_depth_in: 48.5,
    clearance_text: 'Sides 0.125", Top 1", Back 2"',
    energy_kwh_yr: 685,
    shipping_weight_lbs: 344,
    cubic_feet: 59.4,
    energy_star: true,
    ada_compliant: false,
    primary_image: 'https://assets.skulytics.io/assets/images/LF31S6360S-101948303.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LF31S6360S-101948303.webp',
      'https://assets.skulytics.io/assets/images/LF29S8365S-101948106.webp',
      'https://assets.skulytics.io/assets/images/LBNC15231V-105135028.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LRFLS3216S',
    specs: [
      { section: 'Dimensions', spec: 'Width', value: '35.75 in.' },
      { section: 'Clearances', spec: 'Width (90° Door Open)', value: '39.25 in.' },
      { section: 'Energy', spec: 'Annual Usage', value: '685 kWh/yr' }
    ],
    features: [
      { feature: 'Standard-Depth MAX 32 cu. ft.', description: 'Maximizes storage within a standard 36-inch footprint.' },
      { feature: 'ThinQ Smart Diagnosis', description: 'Proactive commercial fleet maintenance alerts.' }
    ],
    certifications: ['ENERGY STAR Certified'],
    color_relation: [{ sku: 'LRFLS3216B', color: 'Black Stainless' }],
    recommended_packages: [{ name: 'Multi-Family Kitchen Package', skus: ['LSIL6336F', 'LDP6810SS'] }],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LRFLC2716S',
    brand_name: 'LG',
    name: 'LG 27 Cu. Ft. Smart Counter-Depth Max French Door Refrigerator',
    category: 'Refrigeration',
    subcategory: 'Refrigerators',
    color: 'PrintProof Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 3199,
    retail_low_usd: 2499,
    retail_source: "Lowe's",
    width_in: 35.75,
    depth_in: 31.25,
    height_in: 70.25,
    door_open_width_in: 38.5,
    door_open_depth_in: 44.25,
    clearance_text: 'Zero Clearance Sides 0.125", Top 1", Back 2"',
    energy_kwh_yr: 640,
    shipping_weight_lbs: 324,
    cubic_feet: 52.1,
    energy_star: true,
    ada_compliant: false,
    primary_image: 'https://assets.skulytics.io/assets/images/LF26C8210S-90551924.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LF26C8210S-90551924.webp',
      'https://assets.skulytics.io/assets/images/LF26C6360S-101948434.webp',
      'https://assets.skulytics.io/assets/images/LBNC15231V-105135029.webp',
      'https://assets.skulytics.io/assets/images/LBNC15231V-105135030.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LRFLC2716S',
    specs: [
      { section: 'Dimensions', spec: 'Width', value: '35.75 in.' },
      { section: 'Clearances', spec: 'Width (90° Door Open)', value: '38.50 in.' },
      { section: 'Clearances', spec: 'Installation Clearance', value: 'Sides 0.125", Top 1", Back 2"' }
    ],
    features: [
      { feature: 'Zero Clearance Door Swing', description: 'Doors open cleanly in tight hallway or wall alcoves.' },
      { feature: 'Counter-Depth MAX', description: 'Flush cabinet alignment with full 27 cu. ft. capacity.' }
    ],
    certifications: ['ENERGY STAR Certified'],
    color_relation: [{ sku: 'LRFLC2716D', color: 'Black Stainless' }],
    recommended_packages: [
      { name: 'Builder Stainless Suite', skus: ['LSIL6336F', 'LDP6810SS'] },
      { name: 'Compact Vent Suite', skus: ['LSEL6335F', 'LSHD3080ST'] }
    ],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LF25Z6211S',
    brand_name: 'LG',
    name: 'LG 25 Cu. Ft. Zero Clearance Counter-Depth 3-Door French Door Refrigerator',
    category: 'Refrigeration',
    subcategory: 'Refrigerators',
    color: 'PrintProof Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 3599,
    retail_low_usd: 2299,
    retail_source: 'Home Depot',
    width_in: 35.75,
    depth_in: 29.75,
    height_in: 70.25,
    door_open_width_in: 36.12,
    door_open_depth_in: 43.0,
    clearance_text: 'Zero Clearance Sides 0.125", Top 1", Back 2"',
    energy_kwh_yr: 612,
    shipping_weight_lbs: 312,
    cubic_feet: 48.8,
    energy_star: true,
    ada_compliant: false,
    primary_image: 'https://assets.skulytics.io/assets/images/LF25G8330S-101948384.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LF25G8330S-101948384.webp',
      'https://assets.skulytics.io/assets/images/LF26C8210S-90551924.webp',
      'https://assets.skulytics.io/assets/images/LBNC15231V-105135031.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LF25Z6211S',
    specs: [
      { section: 'Dimensions', spec: 'Width', value: '35.75 in.' },
      { section: 'Clearances', spec: 'Width (90° Door Open)', value: '36.12 in.' }
    ],
    features: [{ feature: 'Zero Clearance Hinge', description: 'Eliminates side-wall door collision in studio alcoves.' }],
    certifications: ['ENERGY STAR Certified'],
    color_relation: [{ sku: 'LF25Z6211B', color: 'Matte Black' }],
    recommended_packages: [],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LRBWS2404S',
    brand_name: 'LG',
    name: 'LG 24" 11.7 Cu. Ft. Counter-Depth Bottom-Freezer Refrigerator',
    category: 'Refrigeration',
    subcategory: 'Refrigerators',
    color: 'Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 1599,
    retail_low_usd: 1349,
    retail_source: 'Best Buy',
    width_in: 23.63,
    depth_in: 26.63,
    height_in: 73.0,
    door_open_width_in: 24.5,
    door_open_depth_in: 48.0,
    clearance_text: 'Sides 2", Top 2", Back 2"',
    energy_kwh_yr: 410,
    shipping_weight_lbs: 205,
    cubic_feet: 32.8,
    energy_star: true,
    ada_compliant: true,
    primary_image: 'https://assets.skulytics.io/assets/images/LCFS22EXS-101945596.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LCFS22EXS-101945596.webp',
      'https://assets.skulytics.io/assets/images/LT18S2100S-101945560.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LRBWS2404S',
    specs: [
      { section: 'Dimensions', spec: 'Width', value: '23.63 in.' },
      { section: 'Accessibility', spec: 'ADA Compliant', value: 'Yes' }
    ],
    features: [{ feature: 'Compact 24-Inch Footprint', description: 'Built for urban studio developments and ADA units.' }],
    certifications: ['ENERGY STAR Certified', 'ADA Compliant'],
    color_relation: [],
    recommended_packages: [],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LSIL6336F',
    brand_name: 'LG',
    name: 'LG 30" Smart Induction Slide-In Range with ProBake Convection',
    category: 'Cooking',
    subcategory: 'Ranges',
    color: 'PrintProof Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 2399,
    retail_low_usd: 1999,
    retail_source: 'Home Depot',
    width_in: 29.88,
    depth_in: 29.31,
    height_in: 37.25,
    door_open_width_in: 29.88,
    door_open_depth_in: 48.25,
    clearance_text: 'Side Clearance 0" below cooktop',
    energy_kwh_yr: 490,
    shipping_weight_lbs: 238,
    cubic_feet: 24.5,
    energy_star: true,
    ada_compliant: true,
    primary_image: 'https://assets.skulytics.io/assets/images/LSIL6336FE-101945541.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LSIL6336FE-101945541.webp',
      'https://assets.skulytics.io/assets/images/LSIL6334FE-90551917.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LSIL6336F',
    specs: [
      { section: 'Dimensions', spec: 'Width', value: '29.88 in.' },
      { section: 'Electrical', spec: 'Voltage', value: '240V / 40A' }
    ],
    features: [{ feature: 'ProBake Convection', description: 'Rear heating element for even multi-rack baking.' }],
    certifications: ['ENERGY STAR Certified', 'ADA Compliant'],
    color_relation: [{ sku: 'LSIL6336FE', color: 'Black Stainless' }],
    recommended_packages: [],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LSEL6335F',
    brand_name: 'LG',
    name: 'LG 30" Smart Electric Slide-In Range with Air Fry & InstaView',
    category: 'Cooking',
    subcategory: 'Ranges',
    color: 'PrintProof Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 1699,
    retail_low_usd: 1399,
    retail_source: "Lowe's",
    width_in: 29.88,
    depth_in: 29.31,
    height_in: 37.25,
    door_open_width_in: 29.88,
    door_open_depth_in: 48.25,
    clearance_text: 'Side Clearance 0" below cooktop',
    energy_kwh_yr: 520,
    shipping_weight_lbs: 220,
    cubic_feet: 24.5,
    energy_star: false,
    ada_compliant: true,
    primary_image: 'https://assets.skulytics.io/assets/images/LSEL6335FE-90551922.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LSEL6335FE-90551922.webp',
      'https://assets.skulytics.io/assets/images/LSEL6330S-105831314.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LSEL6335F',
    specs: [{ section: 'Dimensions', spec: 'Width', value: '29.88 in.' }],
    features: [{ feature: 'Built-in Air Fry', description: 'Crispy air fry results built into oven.' }],
    certifications: ['ADA Compliant'],
    color_relation: [{ sku: 'LSEL6335D', color: 'Black Stainless' }],
    recommended_packages: [],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LCE3010SB',
    brand_name: 'LG',
    name: 'LG 30" Built-In Radiant Electric Cooktop',
    category: 'Cooking',
    subcategory: 'Cooktops',
    color: 'Black Ceramic Glass',
    built_in: 'Yes',
    msrp_usd: 1099,
    retail_low_usd: 899,
    retail_source: 'Best Buy',
    width_in: 30.0,
    depth_in: 21.69,
    height_in: 4.0,
    door_open_width_in: 30.0,
    door_open_depth_in: 21.69,
    clearance_text: '2" under-counter clearance',
    energy_kwh_yr: 310,
    shipping_weight_lbs: 42,
    cubic_feet: 4.1,
    energy_star: false,
    ada_compliant: true,
    primary_image: 'https://assets.skulytics.io/assets/images/CBIH3013BE-90551919.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/CBIH3013BE-90551919.webp',
      'https://assets.skulytics.io/assets/images/CBED2415B-90551921.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LCE3010SB',
    specs: [{ section: 'Dimensions', spec: 'Width', value: '30.00 in.' }],
    features: [{ feature: 'SmoothTouch Controls', description: 'Easy-to-sanitize flush ceramic glass.' }],
    certifications: ['ADA Compliant'],
    color_relation: [],
    recommended_packages: [],
    rebates: []
  },
  {
    sku: 'LSHD3080ST',
    brand_name: 'LG',
    name: 'LG 30" Wall-Mount Chimney Range Hood (600 CFM)',
    category: 'Cooking',
    subcategory: 'Vent Hoods',
    color: 'Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 949,
    retail_low_usd: 799,
    retail_source: 'AJ Madison',
    width_in: 30.0,
    depth_in: 19.69,
    height_in: 42.0,
    door_open_width_in: 30.0,
    door_open_depth_in: 19.69,
    clearance_text: '24"-30" above cooktop',
    energy_kwh_yr: 95,
    shipping_weight_lbs: 54,
    cubic_feet: 9.8,
    energy_star: false,
    ada_compliant: false,
    primary_image: 'https://assets.skulytics.io/assets/images/MVEM1721F-101945554.webp',
    galleryImages: ['https://assets.skulytics.io/assets/images/MVEM1721F-101945554.webp'],
    doc_url: 'https://www.lg.com/us/support/product/lg-LSHD3080ST',
    specs: [{ section: 'Performance', spec: 'Max Airflow', value: '600 CFM' }],
    features: [{ feature: '600 CFM 5-Speed Blower', description: '71% higher airflow than 350 CFM hoods.' }],
    certifications: [],
    color_relation: [],
    recommended_packages: [],
    rebates: []
  },
  {
    sku: 'WM6700HBA',
    brand_name: 'LG',
    name: 'LG 5.0 Cu. Ft. Mega Capacity Smart Front Load Washer',
    category: 'Washers & Dryers',
    subcategory: 'Washers',
    color: 'Black Steel',
    built_in: 'No',
    msrp_usd: 1399,
    retail_low_usd: 999,
    retail_source: 'Home Depot',
    width_in: 27.0,
    depth_in: 33.25,
    height_in: 39.0,
    door_open_width_in: 27.0,
    door_open_depth_in: 55.0,
    clearance_text: 'Sides 1", Top 1", Back 4"',
    energy_kwh_yr: 105,
    shipping_weight_lbs: 216,
    cubic_feet: 28.4,
    energy_star: true,
    ada_compliant: true,
    primary_image: 'https://assets.skulytics.io/assets/images/WM6998HBA-101945333.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/WM6998HBA-101945333.webp',
      'https://assets.skulytics.io/assets/images/WKHC252HBA-101945490.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-WM6700HBA',
    specs: [
      { section: 'Dimensions', spec: 'Width', value: '27.00 in.' },
      { section: 'Warranty', spec: 'Direct Drive Motor', value: '10 Years' }
    ],
    features: [{ feature: 'TurboWash 360', description: 'Heavy cycles in under 30 minutes.' }],
    certifications: ['ENERGY STAR Most Efficient', 'ADA Compliant'],
    color_relation: [{ sku: 'WM6700HWA', color: 'White' }],
    recommended_packages: [],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'WM3400CW',
    brand_name: 'LG',
    name: 'LG 4.5 Cu. Ft. Multi-Family Closet-Depth Front Load Washer',
    category: 'Washers & Dryers',
    subcategory: 'Washers',
    color: 'White',
    built_in: 'No',
    msrp_usd: 949,
    retail_low_usd: 749,
    retail_source: "Lowe's",
    width_in: 27.0,
    depth_in: 30.25,
    height_in: 39.0,
    door_open_width_in: 27.0,
    door_open_depth_in: 51.5,
    clearance_text: 'Closet-Depth Sides 1", Back 4"',
    energy_kwh_yr: 95,
    shipping_weight_lbs: 203,
    cubic_feet: 25.9,
    energy_star: true,
    ada_compliant: true,
    primary_image: 'https://assets.skulytics.io/assets/images/WKHC252HWA-101945357.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/WKHC252HWA-101945357.webp',
      'https://assets.skulytics.io/assets/images/WT8400CW-90415646.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-WM3400CW',
    specs: [{ section: 'Dimensions', spec: 'Width', value: '27.00 in.' }],
    features: [{ feature: 'Closet-Depth 30.25 in.', description: 'Fits compact multi-family laundry alcoves.' }],
    certifications: ['ENERGY STAR Certified', 'ADA Compliant'],
    color_relation: [],
    recommended_packages: [],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LDP6810SS',
    brand_name: 'LG',
    name: 'LG 24" Top Control Smart Dishwasher with QuadWash Pro & TrueSteam',
    category: 'Dishwashers',
    subcategory: 'Dishwashers',
    color: 'PrintProof Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 1099,
    retail_low_usd: 849,
    retail_source: 'Home Depot',
    width_in: 23.75,
    depth_in: 24.63,
    height_in: 33.63,
    door_open_width_in: 23.75,
    door_open_depth_in: 49.25,
    clearance_text: '24" standard cabinet opening',
    energy_kwh_yr: 238,
    shipping_weight_lbs: 101,
    cubic_feet: 16.2,
    energy_star: true,
    ada_compliant: false,
    primary_image: 'https://assets.skulytics.io/assets/images/LDPH5554S-101948360.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LDPH5554S-101948360.webp',
      'https://assets.skulytics.io/assets/images/LDPH5554D-101948318.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LDP6810SS',
    specs: [{ section: 'Acoustics', spec: 'Noise Level', value: '42 dBA' }],
    features: [{ feature: 'TrueSteam Sanitization', description: 'Reduces water spots and meets NSF sanitization.' }],
    certifications: ['ENERGY STAR Certified'],
    color_relation: [{ sku: 'LDP6810BD', color: 'Black Stainless' }],
    recommended_packages: [],
    rebates: [PROMO_REBATE_2026]
  },
  {
    sku: 'LDT5678SS',
    brand_name: 'LG',
    name: 'LG 24" ADA-Ready Top Control Dishwasher with QuadWash',
    category: 'Dishwashers',
    subcategory: 'Dishwashers',
    color: 'PrintProof Stainless Steel',
    built_in: 'Yes',
    msrp_usd: 849,
    retail_low_usd: 649,
    retail_source: "Lowe's",
    width_in: 23.75,
    depth_in: 24.63,
    height_in: 32.5,
    door_open_width_in: 23.75,
    door_open_depth_in: 48.5,
    clearance_text: '24" ADA low-height cabinet opening',
    energy_kwh_yr: 258,
    shipping_weight_lbs: 94,
    cubic_feet: 15.8,
    energy_star: true,
    ada_compliant: true,
    primary_image: 'https://assets.skulytics.io/assets/images/LDTH5554S-101948345.webp',
    galleryImages: [
      'https://assets.skulytics.io/assets/images/LDTH5554S-101948345.webp',
      'https://assets.skulytics.io/assets/images/LDTH5554D-101948330.webp'
    ],
    doc_url: 'https://www.lg.com/us/support/product/lg-LDT5678SS',
    specs: [{ section: 'Acoustics', spec: 'Noise Level', value: '44 dBA' }],
    features: [{ feature: 'QuadWash 4-Arm Spray', description: 'Multi-motion spray arms clean from every angle.' }],
    certifications: ['ENERGY STAR Certified', 'ADA Compliant'],
    color_relation: [{ sku: 'LDT5678BD', color: 'Black Stainless' }],
    recommended_packages: [],
    rebates: [PROMO_REBATE_2026]
  }
]);

export const UC7_COMPETITOR_REFS = Object.freeze({
  GNE27JYMFS: {
    sku: 'GNE27JYMFS',
    brand_name: 'GE',
    name: 'GE 27.0 cu. ft. French-Door Refrigerator',
    category: 'Refrigeration',
    width_in: 35.75,
    msrp_usd: 2499
  },
  JVW5301SJSS: {
    sku: 'JVW5301SJSS',
    brand_name: 'GE',
    name: 'GE 30" Wall-Mount Pyramid Chimney Hood',
    category: 'Cooking',
    width_in: 30.0,
    msrp_usd: 699
  },
  RF29BB8600QL: {
    sku: 'RF29BB8600QL',
    brand_name: 'Samsung',
    name: 'Samsung Bespoke 29 cu. ft. 4-Door French Door Refrigerator',
    category: 'Refrigeration',
    width_in: 35.75,
    msrp_usd: 3199
  },
  DW80R9950UGAA: {
    sku: 'DW80R9950UGAA',
    brand_name: 'Samsung',
    name: 'Samsung 24" Linear Wash 39 dBA Dishwasher',
    category: 'Dishwashers',
    width_in: 23.88,
    msrp_usd: 1249
  },
  SHV9PCM3N: {
    sku: 'SHV9PCM3N',
    brand_name: 'Bosch',
    name: 'Bosch Benchmark 24" Custom Panel 39 dBA Dishwasher',
    category: 'Dishwashers',
    width_in: 23.56,
    msrp_usd: 2199
  },
  KFED500EBS: {
    sku: 'KFED500EBS',
    brand_name: 'KitchenAid',
    name: 'KitchenAid 30" 5-Element Electric Double Oven Range',
    category: 'Cooking',
    width_in: 29.88,
    msrp_usd: 2349
  },
  WFW6605MC: {
    sku: 'WFW6605MC',
    brand_name: 'Whirlpool',
    name: 'Whirlpool 5.0 cu. ft. Smart Front Load Washer',
    category: 'Washers & Dryers',
    width_in: 27.0,
    msrp_usd: 1149
  }
});

export const UC7_PRESET_PROMPTS = Object.freeze([
  {
    id: 'ambiguous_scope',
    label: '1. Guided Scoping (Open Prompt)',
    prompt: 'We are renovating a 35-unit boutique hotel — help me scope commercial appliances'
  },
  {
    id: 'ventless_retrofit',
    label: '2. No-Duct Ventless Retrofit',
    prompt: 'Historic apartment retrofit with no exterior dryer ducts — need ENERGY STAR ventless heat pump laundry under $2,500'
  },
  {
    id: 'clearance',
    label: '3. 36" Counter-Depth Fit',
    prompt: 'Show 36-inch counter-depth ENERGY STAR LG refrigerators under $3,600 for tight kitchen alcoves'
  },
  {
    id: 'ada_quiet',
    label: '4. ADA & Quiet Dishwashers',
    prompt: 'Find ADA compliant ENERGY STAR LG dishwashers under $1,600 for senior living'
  },
  {
    id: 'induction',
    label: '5. 30" All-Electric Induction',
    prompt: 'Show 30-inch built-in ENERGY STAR LG induction cooktops and ranges under $2,500'
  },
  {
    id: 'inspect',
    label: '6. Gallery & 2026 Rebate Inspector',
    prompt: 'Inspect LRMDS3006D gallery photos, finish variants, clearances, and kitchen packages'
  },
  {
    id: 'competitor_bosch',
    label: '7. Brand Crosswalk (Bosch)',
    prompt: 'Find equivalent or upgrade LG models for our Bosch dishwashers'
  },
  {
    id: 'quote',
    label: '8. 20-Unit USD Quote & Freight',
    prompt: 'Build a 20-unit multi-family quote for LRSXC2306S with Home Depot street price comparison, freight, and 2026 rebate'
  },
  {
    id: 'compare',
    label: '9. 3-Model Spec Comparison',
    prompt: 'Compare LRSXC2306S, CBIH3013BE, and LDNTH862S side by side'
  },
  {
    id: 'booking',
    label: '10. Schedule Consultation',
    prompt: 'Schedule an on-site B2B engineering consultation for LRSXC2306S'
  }
]);

function effectiveUnitPrice(productOrMsrp) {
  if (typeof productOrMsrp === 'number') return Math.max(0, productOrMsrp);
  const p = productOrMsrp || {};
  return Number(p.effective_price_usd || p.msrp_usd || p.map_usd || p.retail_low_usd || 1999);
}

export function calculateUc7B2bQuote(productOrMsrp, options = {}) {
  const product = typeof productOrMsrp === 'object' && productOrMsrp !== null ? productOrMsrp : { msrp_usd: productOrMsrp };
  const qty = Math.max(1, Math.min(500, Math.round(Number(options.units ?? 1) || 1)));
  const msrp = Math.max(0, effectiveUnitPrice(product));
  const installPlan = INSTALL_RATES_USD[options.installPlan] !== undefined ? options.installPlan : 'standard';
  const warrantyPlan = WARRANTY_RATES_USD[options.warrantyPlan] !== undefined ? options.warrantyPlan : 'standard_1yr';
  const includeSiteSurvey = Boolean(options.includeSiteSurvey);

  const discountRate = qty >= 50 ? 0.18 : qty >= 20 ? 0.15 : qty >= 10 ? 0.10 : qty >= 5 ? 0.05 : 0;
  const round2 = (n) => Math.round(n * 100) / 100;
  const round1 = (n) => Math.round(n * 10) / 10;
  const equipmentListUsd = round2(msrp * qty);
  const discountUsd = round2(equipmentListUsd * discountRate);
  const equipmentNetUsd = round2(equipmentListUsd - discountUsd);
  const installFeeUsd = round2(INSTALL_RATES_USD[installPlan] * qty);
  const warrantyFeeUsd = round2(WARRANTY_RATES_USD[warrantyPlan] * qty);
  const surveyFeeUsd = includeSiteSurvey ? SURVEY_FEE_USD : 0;
  const taxable = round2(equipmentNetUsd + installFeeUsd + warrantyFeeUsd + surveyFeeUsd);
  const taxUsd = round2(taxable * TAX_RATE);
  const totalUsd = round2(taxable + taxUsd);

  const retailLowUsd = Number(product.retail_low_usd) > 0 ? Number(product.retail_low_usd) : null;
  const retailSource = product.retail_source || 'Retail Market';
  const retailSavingsUsd = retailLowUsd ? round2((retailLowUsd * qty) - equipmentNetUsd) : 0;
  const kwhYr = Number(product.energy_kwh_yr) || 420;
  const shipWt = Number(product.shipping_weight_lbs) || 210;
  const cuFt = Number(product.cubic_feet) || 28;
  const activeRebate = Array.isArray(product.rebates) && product.rebates.length ? product.rebates[0] : null;

  return {
    units: qty,
    unitMsrpUsd: msrp,
    effectiveUnitPriceUsd: round2(equipmentNetUsd / qty),
    discountRatePct: Math.round(discountRate * 100),
    equipmentListUsd,
    discountUsd,
    equipmentNetUsd,
    installPlan,
    installFeeUsd,
    warrantyPlan,
    warrantyFeeUsd,
    includeSiteSurvey,
    surveyFeeUsd,
    taxUsd,
    totalUsd,
    retailLowUsd,
    retailSource,
    retailSavingsUsd,
    annualEnergyCostUsd: round2(kwhYr * KWH_RATE_USD * qty),
    totalShippingWeightLbs: round1(shipWt * qty),
    totalCubicFeet: round1(cuFt * qty),
    activeRebateName: activeRebate?.name || null
  };
}

function filterLocalLgCatalog(criteria = {}) {
  return UC7_NA_LG_CATALOG.filter((item) => {
    const unitP = effectiveUnitPrice(item);
    if (criteria.categories?.length && !criteria.categories.includes(item.category)) return false;
    if (criteria.maxPriceUsd && unitP > Number(criteria.maxPriceUsd)) return false;
    if (criteria.widthIn && item.width_in != null && Math.abs(item.width_in - Number(criteria.widthIn)) > 1.75) return false;
    if (criteria.energyStarOnly && !item.energy_star) return false;
    if (criteria.adaOnly && !item.ada_compliant) return false;
    if (criteria.builtInOnly && String(item.built_in).toLowerCase() !== 'yes') return false;
    if (criteria.color && !String(item.color || '').toLowerCase().includes(String(criteria.color).toLowerCase())) return false;
    if (criteria.maxNoiseDba && (item.noise_dba == null || Number(item.noise_dba) > Number(criteria.maxNoiseDba))) return false;
    if (criteria.fuelType) {
      const hay = `${item.fuel_type || ''} ${item.name || ''}`.toLowerCase();
      if (!hay.includes(String(criteria.fuelType).toLowerCase())) return false;
    }
    if (criteria.ventingType) {
      const hay = `${item.venting_type || ''} ${item.name || ''}`.toLowerCase();
      if (!hay.includes(String(criteria.ventingType).toLowerCase()) && !hay.includes('heat pump')) return false;
    }
    return true;
  });
}

function searchLocalLgCatalog(criteria = {}, limit = 5) {
  const strictMatches = filterLocalLgCatalog(criteria);
  if (strictMatches.length) return strictMatches.slice(0, limit);

  const relaxedPasses = [
    { ...criteria, color: undefined, maxNoiseDba: undefined, builtInOnly: false, adaOnly: false, energyStarOnly: false },
    { categories: criteria.categories },
    {}
  ];
  for (const pass of relaxedPasses) {
    const out = filterLocalLgCatalog(pass);
    if (out.length) return out.slice(0, limit);
  }
  return UC7_NA_LG_CATALOG.slice(0, limit);
}

function probeLocalFacets(criteria = {}) {
  const cats = criteria.categories?.length ? criteria.categories : [];
  const pool = cats.length ? UC7_NA_LG_CATALOG.filter((p) => cats.includes(p.category)) : UC7_NA_LG_CATALOG;
  const byCat = {};
  for (const p of UC7_NA_LG_CATALOG) {
    byCat[p.category] = (byCat[p.category] || 0) + 1;
  }
  return {
    totalActive: pool.length,
    totalCatalog: UC7_NA_LG_CATALOG.length,
    byCategory: byCat,
    adaCount: pool.filter((p) => p.ada_compliant).length,
    energyStarCount: pool.filter((p) => p.energy_star).length,
    quiet42Count: pool.filter((p) => typeof p.noise_dba === 'number' && p.noise_dba <= 42).length,
    ventlessCount: pool.filter((p) => String(p.venting_type || '').toLowerCase().includes('ventless')).length,
    inductionCount: pool.filter((p) => String(p.fuel_type || '').toLowerCase().includes('induction')).length,
    builtInCount: pool.filter((p) => String(p.built_in || '').toLowerCase() === 'yes').length,
    compact24Count: pool.filter((p) => p.width_in != null && Math.abs(p.width_in - 24) <= 1.25).length,
    under1500Count: pool.filter((p) => effectiveUnitPrice(p) <= 1500).length
  };
}

function buildActiveSlotBadges(slots = {}) {
  const badges = [];
  if (slots.categories?.length) badges.push({ text: slots.categories.join(' · '), tone: 'indigo' });
  if (slots.widthIn) badges.push({ text: `${Math.round(slots.widthIn)} in. Width`, tone: 'indigo' });
  if (slots.maxPriceUsd) badges.push({ text: `<= $${Number(slots.maxPriceUsd).toLocaleString('en-US')} USD`, tone: 'emerald' });
  if (slots.adaOnly) badges.push({ text: 'ADA Compliant', tone: 'emerald' });
  if (slots.energyStarOnly) badges.push({ text: 'ENERGY STAR', tone: 'emerald' });
  if (slots.builtInOnly) badges.push({ text: 'Built-In / Flush', tone: 'indigo' });
  if (slots.maxNoiseDba) badges.push({ text: `<= ${Math.round(slots.maxNoiseDba)} dBA`, tone: 'emerald' });
  if (slots.fuelType) badges.push({ text: String(slots.fuelType), tone: 'indigo' });
  if (slots.ventingType) badges.push({ text: String(slots.ventingType), tone: 'indigo' });
  if (slots.competitorBrand) badges.push({ text: `Crosswalk: ${slots.competitorBrand}`, tone: 'crimson' });
  if (slots.units && Number(slots.units) !== 10) badges.push({ text: `${slots.units} Units`, tone: 'crimson' });
  return badges;
}

export function buildUc7ConciergeSurface(surfaceId = UC7_SURFACE_ID) {
  const components = [
    { id: 'root', component: 'Column', children: ['concHdr', 'concKpi', 'concPrompts'] },
    {
      id: 'concHdr',
      component: 'SectionHeader',
      eyebrow: 'LG North America Commercial Desk',
      title: 'Adaptive B2B Product & Engineering Workspace',
      subtitle: 'Start with a broad project scenario, an installation constraint, a competitor brand, or any natural-language request — the workspace guides and narrows dynamically.',
      badge: '332 LG · 195 Comp SKUs',
      badgeTone: 'indigo'
    },
    {
      id: 'concKpi',
      component: 'KpiStrip',
      items: [
        { label: 'Verified LG Catalog', value: '332 SKUs', delta: '261 Active', tone: 'neutral', caption: 'Cooking 86 · Laundry 99 · Fridge 55 · Dish 21' },
        { label: 'Competitor Crosswalk', value: '195 SKUs', delta: '7 Brands', tone: 'positive', caption: 'GE · Samsung · Bosch · Whirlpool · KitchenAid' },
        { label: 'MEP & Acoustic Specs', value: '17 Ventless', delta: '8 Ind · 6 <=42dBA', tone: 'accent', caption: 'Derived dBA, fuel, venting & 2026 ThinQ rebate' },
        { label: 'Volume Tier Floor', value: 'Up to 18%', delta: '5 to 100+ Units', tone: 'positive', caption: 'USD quotes with freight lbs & kWh/yr TCO' }
      ]
    },
    {
      id: 'concPrompts',
      component: 'InteractivePromptGrid',
      title: 'Explore Open-Ended & Guided B2B Workflows',
      subtitle: 'Backed by Decision-1 routing + live SQLite facet verification',
      items: [
        {
          title: 'Scope a 35-Unit Boutique Hotel',
          badge: 'Guided Intake',
          description: 'Start broad and narrow down by category, budget, and compliance with live facet counts.',
          prompt: UC7_PRESET_PROMPTS[0].prompt
        },
        {
          title: 'Historic Retrofit: No Dryer Ducts',
          badge: 'Ventless · MEP',
          description: 'Translate no-duct building constraints into 17 verified Heat Pump & Ventless laundry units.',
          prompt: UC7_PRESET_PROMPTS[1].prompt
        },
        {
          title: '36" Counter-Depth & Alcove Fit',
          badge: 'Clearances',
          description: 'Filter 36-inch counter-depth ENERGY STAR refrigerators under $3,600 with 90° door swing specs.',
          prompt: UC7_PRESET_PROMPTS[2].prompt
        },
        {
          title: 'Bosch Brand Competitor Crosswalk',
          badge: '7 Brands',
          description: 'Replace Bosch dishwashers without memorizing SKUs — automatic brand crosswalk.',
          prompt: UC7_PRESET_PROMPTS[6].prompt
        },
        {
          title: '20-Unit USD Quote, Freight & TCO',
          badge: 'Quote + TCO',
          description: 'Simulate 15% volume discount on LRSXC2306S with shipping lbs, cubic ft, and annual kWh.',
          prompt: UC7_PRESET_PROMPTS[7].prompt
        },
        {
          title: 'LRMDS3006D Gallery & 2026 Rebate',
          badge: '16 Views',
          description: 'Inspect multi-angle gallery assets, finish variants, kitchen suites, and 2026 ThinQ warranty.',
          prompt: UC7_PRESET_PROMPTS[5].prompt
        }
      ]
    }
  ];

  return [
    { version: '1.0', createSurface: { surfaceId, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
    { version: '1.0', updateDataModel: { surfaceId, path: '/', value: { stage: 'concierge' } } },
    { version: '1.0', updateComponents: { surfaceId, components } }
  ];
}

export function buildUc7ClarificationSurface(slots = {}, facets = probeLocalFacets(), surfaceId = UC7_SURFACE_ID) {
  const badges = buildActiveSlotBadges(slots);
  const byCat = facets.byCategory || {};
  const dataModel = {
    stage: 'clarify',
    filters: {
      categories: Array.isArray(slots.categories) ? slots.categories : [],
      maxBudget: Number(slots.maxPriceUsd || 3500),
      energyStarOnly: Boolean(slots.energyStarOnly),
      adaOnly: Boolean(slots.adaOnly)
    }
  };
  const rootChildren = ['clarHdr'];
  const components = [
    {
      id: 'clarHdr',
      component: 'SectionHeader',
      eyebrow: 'GUIDED B2B PROJECT SCOPING',
      title: 'Narrow Your Commercial Appliance Specification',
      subtitle: 'Select an appliance category, installation constraint, or budget ceiling below based on verified catalog inventory.',
      badge: `${facets.totalCatalog} Verified Models`,
      badgeTone: 'indigo'
    }
  ];
  if (badges.length) {
    rootChildren.push('clarBadges');
    components.push({ id: 'clarBadges', component: 'BadgeGroup', items: badges });
  }
  rootChildren.push('clarKpis', 'clarFilterCard', 'clarPrompts');
  components.push(
    {
      id: 'clarKpis',
      component: 'KpiStrip',
      items: [
        { label: 'Cooking', value: `${byCat.Cooking || 0} Active`, caption: 'Induction · Gas · Dual Fuel · Hoods' },
        { label: 'Washers & Dryers', value: `${byCat['Washers & Dryers'] || 0} Active`, caption: `Ventless ${facets.ventlessCount} · 24" ${facets.compact24Count}` },
        { label: 'Refrigeration', value: `${byCat.Refrigeration || 0} Active`, caption: '36" Counter-Depth · ADA · Zero-Clearance' },
        { label: 'Dishwashers', value: `${byCat.Dishwashers || 0} Active`, caption: '39-42 dBA Quiet · ADA Compliant' }
      ]
    },
    { id: 'clarFilterCard', component: 'Card', child: 'clarFilterCol' },
    { id: 'clarFilterCol', component: 'Column', children: ['clarCatPicker', 'clarControlsRow'] },
    {
      id: 'clarCatPicker',
      component: 'ChoicePicker',
      label: 'Select Target Categories',
      variant: 'multipleSelection',
      displayStyle: 'chips',
      value: { '@path': '/filters/categories' },
      options: UC7_CATEGORIES.map((c) => ({ label: c, value: c }))
    },
    { id: 'clarControlsRow', component: 'Row', align: 'center', children: ['clarBudgetSlider', 'clarEnergyCheck', 'clarAdaCheck', 'clarApplyBtn'] },
    { id: 'clarBudgetSlider', component: 'Slider', label: 'Max Unit Price (USD): ', min: 600, max: 5000, steps: 22, value: { '@path': '/filters/maxBudget' } },
    { id: 'clarEnergyCheck', component: 'CheckBox', label: 'ENERGY STAR', value: { '@path': '/filters/energyStarOnly' } },
    { id: 'clarAdaCheck', component: 'CheckBox', label: 'ADA Compliant', value: { '@path': '/filters/adaOnly' } },
    {
      id: 'clarApplyBtn',
      component: 'Button',
      variant: 'primary',
      child: 'clarApplyTxt',
      action: {
        event: {
          name: 'apply_filters',
          context: {
            categories: { '@path': '/filters/categories' },
            maxBudget: { '@path': '/filters/maxBudget' },
            energyStarOnly: { '@path': '/filters/energyStarOnly' },
            adaOnly: { '@path': '/filters/adaOnly' }
          }
        }
      }
    },
    { id: 'clarApplyTxt', component: 'Text', text: 'Apply Scope', variant: 'body' },
    {
      id: 'clarPrompts',
      component: 'InteractivePromptGrid',
      title: 'Recommended Narrowing Paths (Zero Dead-End Counts)',
      items: [
        { title: `Ventless Laundry (${facets.ventlessCount} Models)`, badge: 'No Ducts', description: 'Zero exterior ducting Heat Pump dryers & combos.', prompt: UC7_PRESET_PROMPTS[1].prompt },
        { title: '36" Counter-Depth Fridges', badge: 'Alcove Fit', description: 'Flush-fit French door & Side-by-Side refrigeration.', prompt: UC7_PRESET_PROMPTS[2].prompt },
        { title: `All-Electric Induction (${facets.inductionCount} Models)`, badge: 'Cooking', description: '30" induction cooktops and slide-in ranges.', prompt: UC7_PRESET_PROMPTS[4].prompt },
        { title: 'ADA & Quiet Dishwashers', badge: 'ADA · 39 dBA', description: 'Accessible 32" ADA and 39 dBA TrueSteam units.', prompt: UC7_PRESET_PROMPTS[3].prompt }
      ]
    }
  );
  components.unshift({ id: 'root', component: 'Column', children: rootChildren });
  return [
    { version: '1.0', createSurface: { surfaceId, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
    { version: '1.0', updateDataModel: { surfaceId, path: '/', value: dataModel } },
    { version: '1.0', updateComponents: { surfaceId, components } }
  ];
}

export function buildUc7TradeoffSurface(products, slots = {}, relaxedFields = [], facets = probeLocalFacets(), surfaceId = UC7_SURFACE_ID) {
  const sliced = products.slice(0, 3);
  const badges = buildActiveSlotBadges(slots);
  const conflictText = relaxedFields.length ? relaxedFields.join(', ') : 'Combined constraints';
  const minPrice = sliced.length ? Math.min(...sliced.map(effectiveUnitPrice)) : 1049;
  const catLabel = slots.categories?.[0] || 'Dishwashers';

  const cardIds = [];
  const productCards = sliced.map((p, idx) => {
    const cid = `trdCard_${idx}`;
    cardIds.push(cid);
    const unitP = effectiveUnitPrice(p);
    return {
      id: cid,
      component: 'ProductCard',
      sku: p.sku,
      name: p.name,
      imageUrl: p.primary_image,
      statusLabel: `${p.category} · Closest Alternative`,
      priceLabel: `$${unitP.toLocaleString('en-US')} USD List`,
      streetLowLabel: p.retail_low_usd ? `${p.retail_source} Low $${Number(p.retail_low_usd).toLocaleString('en-US')}` : undefined,
      specs: [
        { label: 'Width', value: `${p.width_in}"` },
        { label: 'Compliance', value: `${p.energy_star ? 'ENERGY STAR®' : 'Standard'} · ${p.ada_compliant ? 'ADA' : 'Non-ADA'}` }
      ],
      actions: [
        { label: 'Configure B2B Quote', variant: 'primary', actionName: 'select_product', context: { sku: p.sku } },
        { label: 'Gallery & Clearances', variant: 'default', actionName: 'inspect_product', context: { sku: p.sku } }
      ]
    };
  });

  const rootChildren = ['trdHdr'];
  const components = [
    {
      id: 'trdHdr',
      component: 'SectionHeader',
      eyebrow: 'SPEC CONFLICT & TRADE-OFF ADVISOR',
      title: '0 Exact Matches — Review Closest Verified Alternatives',
      subtitle: `No single SKU satisfies all constraints simultaneously (${conflictText}). Choose a priority path or inspect the closest alternatives below.`,
      badge: '0 Exact · Trade-Off',
      badgeTone: 'crimson'
    }
  ];
  if (badges.length) {
    rootChildren.push('trdBadges');
    components.push({ id: 'trdBadges', component: 'BadgeGroup', items: badges });
  }
  rootChildren.push('trdTable', ...cardIds, 'trdTiles');
  components.push(
    {
      id: 'trdTable',
      component: 'SpecTable',
      title: 'Constraint Conflict Diagnostic',
      badge: 'Zero-Hallucination Check',
      badgeTone: 'crimson',
      rows: [
        { label: 'Exact Intersection Count', value: '0 verified models', highlight: true, tone: 'accent' },
        { label: 'Conflicting Constraint(s)', value: conflictText },
        { label: 'Closest Verified Starting Price', value: `$${minPrice.toLocaleString('en-US')} USD List`, tone: 'positive', mono: true },
        { label: 'ADA Models in Scope', value: `${facets.adaCount} verified SKU(s)` }
      ]
    },
    ...productCards,
    {
      id: 'trdTiles',
      component: 'InteractivePromptGrid',
      title: 'Choose Your Priority Trade-Off',
      items: [
        { title: `Raise Budget Ceiling ($${Math.max(minPrice + 200, 1200).toLocaleString('en-US')}+)`, badge: 'Keep Specs', description: `Keep ${catLabel} compliance specs and adjust budget cap.`, prompt: `Show ${catLabel} LG models under $${Math.max(minPrice + 200, 1800)}` },
        { title: 'Prioritize ADA Compliance Only', badge: 'ADA Focus', description: 'Keep ADA reach/height compliance and relax acoustic/price limits.', prompt: `Show ADA compliant ${catLabel} LG models` }
      ]
    }
  );
  components.unshift({ id: 'root', component: 'Column', children: rootChildren });
  return [
    { version: '1.0', createSurface: { surfaceId, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
    { version: '1.0', updateDataModel: { surfaceId, path: '/', value: { stage: 'tradeoff', products: sliced.map((p) => ({ sku: p.sku, name: p.name })) } } },
    { version: '1.0', updateComponents: { surfaceId, components } }
  ];
}

export function buildUc7OutOfScopeSurface(userMessage = '', facets = probeLocalFacets(), surfaceId = UC7_SURFACE_ID) {
  const byCat = facets.byCategory || {};
  const components = [
    { id: 'root', component: 'Column', children: ['oosHdr', 'oosKpis', 'oosTiles'] },
    {
      id: 'oosHdr',
      component: 'SectionHeader',
      eyebrow: 'CATALOG SCOPE GUIDE',
      title: 'Supported LG North America Commercial Kitchen & Laundry Lines',
      subtitle: `Your request ("${String(userMessage).slice(0, 80)}") falls outside this studio's verified appliance catalog. Select one of our 4 supported commercial categories below.`,
      badge: '4 Appliance Lines',
      badgeTone: 'indigo'
    },
    {
      id: 'oosKpis',
      component: 'KpiStrip',
      items: [
        { label: 'Verified LG Catalog', value: `${facets.totalCatalog} SKUs`, delta: '4 Categories', tone: 'positive', caption: 'Cooking · Laundry · Fridge · Dish' },
        { label: 'Competitor Crosswalk', value: '7 Brands', delta: '195 Refs', caption: 'GE · Samsung · Bosch · Whirlpool · KitchenAid' },
        { label: 'Not Covered Here', value: 'TV / HVAC', caption: 'Displays, PTAC/VRF, small countertop excluded' }
      ]
    },
    {
      id: 'oosTiles',
      component: 'InteractivePromptGrid',
      title: 'Explore Supported Commercial Appliance Workflows',
      items: [
        { title: `Commercial Cooking (${byCat.Cooking || 0})`, badge: 'Induction · Gas', description: '30" induction ranges/cooktops and dual-fuel suites.', prompt: UC7_PRESET_PROMPTS[4].prompt },
        { title: `Ventless Laundry (${byCat['Washers & Dryers'] || 0})`, badge: 'Ventless · 24"', description: 'No-duct Heat Pump dryers, WashTower, and 24" compact washers.', prompt: UC7_PRESET_PROMPTS[1].prompt },
        { title: `Commercial Refrigeration (${byCat.Refrigeration || 0})`, badge: 'Counter-Depth', description: '36" zero-clearance French door, Side-by-Side, and ADA models.', prompt: UC7_PRESET_PROMPTS[2].prompt },
        { title: `Quiet & ADA Dishwashers (${byCat.Dishwashers || 0})`, badge: '39 dBA · ADA', description: 'Ultra-quiet <=42 dBA TrueSteam and ADA low-height dishwashers.', prompt: UC7_PRESET_PROMPTS[3].prompt }
      ]
    }
  ];
  return [
    { version: '1.0', createSurface: { surfaceId, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
    { version: '1.0', updateDataModel: { surfaceId, path: '/', value: { stage: 'out_of_scope' } } },
    { version: '1.0', updateComponents: { surfaceId, components } }
  ];
}

function buildLocalCrosswalkSplitComponent(comp, topLg) {
  const compPrice = Number(comp?.msrp_usd || 0);
  const lgPrice = effectiveUnitPrice(topLg);
  const diffP = compPrice > 0 ? Math.round(lgPrice - compPrice) : 0;
  const lgW = Number(topLg?.width_in || 0);
  const compW = Number(comp?.width_in || 0);
  const diffW = (lgW > 0 && compW > 0) ? +(lgW - compW).toFixed(2) : null;
  const lgDba = Number(topLg?.noise_dba || 0);
  const compDba = Number(comp?.noise_dba || 0);

  const deltas = [];
  if (compPrice > 0) {
    deltas.push({
      label: 'List Price Delta',
      deltaText: diffP < 0 ? `-$${Math.abs(diffP).toLocaleString('en-US')} / u` : (diffP > 0 ? `+$${diffP.toLocaleString('en-US')} / u` : '$0 Diff'),
      caption: diffP <= 0 ? `Lower commercial list vs ${comp.brand_name}` : `Upgrade tier vs ${comp.brand_name} baseline`,
      pct: Math.min(100, Math.max(18, Math.round((Math.abs(diffP) / Math.max(compPrice, 1)) * 300))),
      tone: diffP <= 0 ? 'positive' : 'accent'
    });
  }
  if (lgDba > 0 && compDba > 0) {
    const diffN = +(lgDba - compDba).toFixed(1);
    deltas.push({
      label: 'Acoustic Delta',
      deltaText: diffN < 0 ? `-${Math.abs(diffN)} dBA` : (diffN > 0 ? `+${diffN} dBA` : 'Equal dBA'),
      caption: `${lgDba} dBA LG vs ${compDba} dBA ${comp.sku}`,
      pct: diffN !== 0 ? Math.min(95, Math.max(25, Math.round(Math.abs(diffN) * 14))) : 50,
      tone: diffN <= 0 ? 'positive' : 'neutral'
    });
  }
  if (diffW !== null) {
    deltas.push({
      label: 'Alcove Width Fit',
      deltaText: Math.abs(diffW) <= 0.5 ? 'Exact Fit' : `${diffW > 0 ? '+' : ''}${diffW} in`,
      caption: `LG ${lgW}" W vs ${comp.brand_name} ${compW}" W`,
      pct: Math.abs(diffW) <= 0.5 ? 94 : 65,
      tone: Math.abs(diffW) <= 0.5 ? 'indigo' : 'neutral'
    });
  }
  if (!deltas.length) {
    deltas.push({
      label: 'Commercial Match',
      deltaText: 'Verified Drop-In',
      caption: `${topLg.sku} matched to ${comp.brand_name} ${comp.sku}`,
      pct: 86,
      tone: 'indigo'
    });
  }

  return {
    id: 'crosswalkSplit',
    component: 'CrosswalkSplitCard',
    title: `Competitor Crosswalk: ${comp.brand_name} ${comp.sku} -> LG ${topLg.sku}`,
    subtitle: 'Curated North America commercial spec & USD list comparison',
    badge: deltas.some((d) => d.tone === 'positive') ? 'Upgrade Matched' : 'Verified Match',
    competitor: {
      sku: comp.sku,
      brand: comp.brand_name,
      name: comp.name || `${comp.brand_name} Reference`,
      priceLabel: compPrice > 0 ? `$${compPrice.toLocaleString('en-US')} MSRP` : 'MSRP Not Listed',
      specs: [
        { label: 'Width', value: compW > 0 ? `${compW}"` : 'Not listed' },
        { label: 'Depth', value: comp.depth_in ? `${comp.depth_in}"` : 'Not listed' },
        { label: 'Noise', value: compDba > 0 ? `${compDba} dBA` : 'Not listed' },
        { label: 'ENERGY STAR', value: comp.energy_star ? 'Certified' : 'Standard' }
      ]
    },
    lgProduct: {
      sku: topLg.sku,
      name: topLg.name,
      imageUrl: topLg.primary_image,
      priceLabel: `$${lgPrice.toLocaleString('en-US')} List`,
      streetLowLabel: topLg.retail_low_usd ? `${topLg.retail_source} Low $${Number(topLg.retail_low_usd).toLocaleString('en-US')}` : '',
      specs: [
        { label: 'Width', value: lgW > 0 ? `${lgW}"` : 'Not listed' },
        { label: 'Depth', value: topLg.depth_in ? `${topLg.depth_in}"` : 'Not listed' },
        { label: 'Noise', value: lgDba > 0 ? `${lgDba} dBA` : 'Not listed' },
        { label: 'ENERGY STAR', value: topLg.energy_star ? 'Certified' : 'Standard' }
      ]
    },
    deltas,
    actions: [
      { label: `Configure Quote (${topLg.sku})`, variant: 'primary', actionName: 'select_product', context: { sku: topLg.sku } },
      { label: 'Inspect Clearances', variant: 'default', actionName: 'inspect_product', context: { sku: topLg.sku } }
    ]
  };
}

function buildLocalClearanceDiagramComponent(product, targetWidthIn = null) {
  const w = Number(product?.width_in || 0) || null;
  const d = Number(product?.depth_in || 0) || null;
  const h = Number(product?.height_in || 0) || null;
  const doorW = Number(product?.door_open_width_in || 0) || null;
  const doorD = Number(product?.door_open_depth_in || 0) || null;
  const opening = Number(targetWidthIn || 0) || (w ? +(w + 0.25).toFixed(2) : null);

  let fitStatus = 'verify';
  let statusLabel = 'VERIFY SPEC PDF';
  let marginText = 'Width not listed — verify official CAD spec sheet';
  if (w && opening) {
    const margin = +(opening - w).toFixed(2);
    if (margin < 0) {
      fitStatus = 'exceed';
      statusLabel = `EXCEEDS BY ${Math.abs(margin)}"`;
      marginText = `Cabinet (${w}") exceeds ${opening}" opening by ${Math.abs(margin)}"`;
    } else if (margin < 0.25) {
      fitStatus = 'tight';
      statusLabel = `TIGHT · ${margin}" MARGIN`;
      marginText = `${margin}" total side clearance inside ${opening}" alcove`;
    } else {
      fitStatus = 'pass';
      statusLabel = `PASS · ${margin}" MARGIN`;
      marginText = `${margin}" total side clearance inside ${opening}" alcove`;
    }
  }

  return {
    id: 'clearanceDiagram',
    component: 'ClearanceFitDiagram',
    title: `Architectural Alcove & 90° Clearance Blueprint · ${product.sku}`,
    subtitle: product.name,
    sku: product.sku,
    targetOpeningIn: opening,
    widthIn: w,
    depthIn: d,
    heightIn: h,
    doorOpenWidthIn: doorW,
    doorOpenDepthIn: doorD,
    clearanceText: product.clearance_text || 'Refer to official installation guide for ventilation spacing.',
    fitStatus,
    statusLabel,
    marginText,
    actions: [
      { label: 'Spec PDF ↗', variant: 'default', url: product.doc_url },
      { label: 'Configure B2B Quote', variant: 'primary', actionName: 'select_product', context: { sku: product.sku } }
    ]
  };
}

function buildLocalTcoChartComponent(products, units = 20) {
  const qty = Math.max(1, Math.min(500, Number(units || 20)));
  const top = products.slice(0, 4);
  if (top.length >= 2) {
    const rows = top.map((p) => {
      const q = calculateUc7B2bQuote(p, { units: qty });
      const e5yr = Math.round(q.annualEnergyCostUsd * 5);
      return { p, q, e5yr, total: Math.round(q.equipmentNetUsd + e5yr) };
    });
    const minTot = Math.min(...rows.map((r) => r.total));
    return {
      id: 'tcoChart',
      component: 'TcoBarChart',
      title: `5-Year Fleet TCO Comparison (${qty} Units)`,
      subtitle: `Equipment Net (${rows[0].q.discountRatePct}% tier) + 5-Year Electricity @ $0.16/kWh`,
      mode: 'fleet_tco',
      units: qty,
      discountRatePct: rows[0].q.discountRatePct,
      series: rows.map((r) => ({
        label: r.p.sku,
        sublabel: `${r.p.energy_kwh_yr || 420} kWh/yr · ${r.q.discountRatePct}% Tier`,
        badge: r.total === minTot ? 'Lowest 5-Yr TCO' : '',
        primaryValueUsd: Math.round(r.q.equipmentNetUsd),
        secondaryValueUsd: r.e5yr,
        totalUsd: r.total,
        primaryLabel: 'Equipment Net',
        secondaryLabel: '5-Yr Energy',
        highlight: r.total === minTot
      })),
      footnote: 'Sourced from verified LG North America B2B list prices and kWh/yr ratings.'
    };
  }
  const p0 = top[0];
  const tiers = [[1, '1–4 Units'], [5, '5–9 Units'], [10, '10–19 Units'], [20, '20–49 Units'], [50, '50+ Units']];
  const activeMin = qty >= 50 ? 50 : qty >= 20 ? 20 : qty >= 10 ? 10 : qty >= 5 ? 5 : 1;
  return {
    id: 'tcoChart',
    component: 'TcoBarChart',
    title: `Commercial Volume Tier Pricing Curve · ${p0.sku}`,
    subtitle: `Net USD unit price across B2B order tiers (${qty} units selected)`,
    mode: 'volume_tiers',
    units: qty,
    series: tiers.map(([tQty, lbl]) => {
      const q = calculateUc7B2bQuote(p0, { units: tQty });
      return {
        label: lbl,
        sublabel: `${q.discountRatePct}% Tier`,
        badge: tQty === activeMin ? `Active (${qty}u)` : '',
        primaryValueUsd: q.effectiveUnitPriceUsd,
        secondaryValueUsd: 0,
        totalUsd: q.effectiveUnitPriceUsd,
        primaryLabel: 'Net Unit Price',
        secondaryLabel: '',
        highlight: tQty === activeMin
      };
    }),
    footnote: 'Excludes installation, extended warranty, and 8.25% estimated sales tax.'
  };
}

export function buildUc7DiscoverySurface(products, criteria = {}, competitor = null, surfaceId = UC7_SURFACE_ID) {
  const sliced = products.slice(0, 5);
  const dataModel = {
    stage: 'discover',
    filters: {
      categories: Array.isArray(criteria.categories) ? criteria.categories : [],
      maxBudget: Number(criteria.maxPriceUsd || 4500),
      energyStarOnly: Boolean(criteria.energyStarOnly),
      adaOnly: Boolean(criteria.adaOnly)
    },
    products: sliced.map((p) => ({ sku: p.sku, name: p.name })),
    competitor: competitor || {}
  };

  const title = competitor
    ? `Equivalent & Upgrade LG Models for ${competitor.sku}`
    : 'LG North America B2B Product Matches';
  const compNameClean = competitor?.name
    ? (String(competitor.name).toLowerCase().startsWith(String(competitor.brand_name || '').toLowerCase())
      ? competitor.name
      : `${competitor.brand_name} ${competitor.name}`)
    : `${competitor?.brand_name || ''} Reference`;
  const subtitle = competitor
    ? `Reference: ${compNameClean} (${competitor.width_in}" W · MSRP $${Number(competitor.msrp_usd).toLocaleString('en-US')} USD)`
    : 'Verified commercial alcove clearances, lowest US street benchmarks, and 2026 ThinQ warranty eligibility.';

  const cardIds = [];
  const productCards = [];
  sliced.forEach((p, idx) => {
    const cid = `prodCard_${idx}`;
    const unitP = effectiveUnitPrice(p);
    const streetStr = p.retail_low_usd
      ? `${p.retail_source} Low $${Number(p.retail_low_usd).toLocaleString('en-US')}`
      : '';
    cardIds.push(cid);
    productCards.push({
      id: cid,
      component: 'ProductCard',
      sku: p.sku,
      name: p.name,
      imageUrl: p.primary_image,
      statusLabel: `${p.category} · In Stock`,
      priceLabel: `$${unitP.toLocaleString('en-US')} USD List`,
      streetLowLabel: streetStr || undefined,
      rebateLabel: (p.rebates || []).length ? '2026 ThinQ Rebate' : undefined,
      specs: [
        { label: 'Cabinet / 90° Door', value: `${p.width_in}" W · ${p.door_open_width_in || p.width_in}"` },
        { label: 'Clearance', value: p.clearance_text },
        { label: 'Energy / Cert', value: `${p.energy_kwh_yr} kWh/yr · ${p.energy_star ? 'ENERGY STAR®' : 'Standard'}` },
        { label: 'Finish / ADA', value: `${p.color} · ${p.ada_compliant ? 'ADA' : 'Standard'}` }
      ],
      actions: [
        { label: 'Configure B2B Quote', variant: 'primary', actionName: 'select_product', context: { sku: p.sku } },
        { label: 'Gallery & Clearances', variant: 'default', actionName: 'inspect_product', context: { sku: p.sku } },
        { label: 'Spec PDF ↗', variant: 'ghost', url: p.doc_url }
      ]
    });
  });

  const extraVisualBlocks = [];
  const extraVisualIds = [];
  if (competitor && sliced.length) {
    extraVisualIds.push('complianceCallout', 'crosswalkSplit');
    extraVisualBlocks.push({
      id: 'complianceCallout',
      component: 'ComplianceCallout',
      title: '2026 Commercial Crosswalk & Compliance Verified',
      message: `Equivalent LG commercial candidates matched to ${competitor.brand_name} ${competitor.sku} using verified dimensions and USD list pricing.`,
      badge: 'Crosswalk Verified',
      tone: 'positive',
      pills: [{ text: `${competitor.brand_name} Baseline`, tone: 'indigo' }, { text: '2026 ThinQ Warranty', tone: 'emerald' }]
    });
    extraVisualBlocks.push(buildLocalCrosswalkSplitComponent(competitor, sliced[0]));
  }
  if (criteria.showClearanceDiagram && sliced.length) {
    extraVisualIds.push('clearanceDiagram');
    extraVisualBlocks.push(buildLocalClearanceDiagramComponent(sliced[0], criteria.widthIn || null));
  }
  if (criteria.showTcoChart && sliced.length) {
    extraVisualIds.push('tcoChart');
    extraVisualBlocks.push(buildLocalTcoChartComponent(sliced, criteria.units || 20));
  }

  const components = [
    { id: 'root', component: 'Column', children: ['hdrSec', ...extraVisualIds, 'filterCard', ...cardIds, 'nextSteps'] },
    {
      id: 'hdrSec',
      component: 'SectionHeader',
      eyebrow: competitor ? `Competitor Crosswalk · ${competitor.brand_name}` : 'Catalog Discovery',
      title,
      subtitle,
      badge: `${sliced.length} Matches`,
      badgeTone: 'crimson'
    },
    ...extraVisualBlocks,
    { id: 'filterCard', component: 'Card', child: 'filterCol' },
    { id: 'filterCol', component: 'Column', children: ['catPicker', 'filterControlsRow'] },
    {
      id: 'catPicker',
      component: 'ChoicePicker',
      label: 'Narrow by Category',
      variant: 'multipleSelection',
      displayStyle: 'chips',
      value: { '@path': '/filters/categories' },
      options: UC7_CATEGORIES.map((c) => ({ label: c, value: c }))
    },
    { id: 'filterControlsRow', component: 'Row', align: 'center', children: ['budgetSlider', 'energyCheck', 'adaCheck', 'applyFilterBtn'] },
    {
      id: 'budgetSlider',
      component: 'Slider',
      label: 'Max Price (USD) · $',
      min: 600,
      max: 5000,
      steps: 22,
      value: { '@path': '/filters/maxBudget' }
    },
    { id: 'energyCheck', component: 'CheckBox', label: 'ENERGY STAR', value: { '@path': '/filters/energyStarOnly' } },
    { id: 'adaCheck', component: 'CheckBox', label: 'ADA Compliant', value: { '@path': '/filters/adaOnly' } },
    {
      id: 'applyFilterBtn',
      component: 'Button',
      variant: 'default',
      child: 'applyFilterTxt',
      action: {
        event: {
          name: 'apply_filters',
          context: {
            categories: { '@path': '/filters/categories' },
            maxBudget: { '@path': '/filters/maxBudget' },
            energyStarOnly: { '@path': '/filters/energyStarOnly' },
            adaOnly: { '@path': '/filters/adaOnly' }
          }
        }
      }
    },
    { id: 'applyFilterTxt', component: 'Text', text: 'Apply Filters', variant: 'body' },
    ...productCards,
    {
      id: 'nextSteps',
      component: 'InteractivePromptGrid',
      title: 'Continue Without Re-Typing',
      items: [
        { title: 'Compare Matched Models', badge: 'Matrix', description: 'View side-by-side clearances, kWh/yr, and rebates.', actionName: 'compare_models' },
        { title: 'Configure 20-Unit Hospitality Quote', badge: 'USD Quote', description: 'Simulate bulk volume pricing on the lead recommendation.', prompt: `Prepare a 20-unit quote on ${sliced[0]?.sku || 'LRSXC2306S'} with pro warranty` }
      ]
    }
  ];

  return [
    { version: '1.0', createSurface: { surfaceId, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
    { version: '1.0', updateDataModel: { surfaceId, path: '/', value: dataModel } },
    { version: '1.0', updateComponents: { surfaceId, components } }
  ];
}

export function buildUc7ProductDetailSurface(product, surfaceId = UC7_SURFACE_ID, selectedFinish = '') {
  const gallery = (product.galleryImages?.length ? product.galleryImages : [product.primary_image]).map((url) => ({ url }));
  const finishOptions = [{ label: `${product.color} — ${product.sku}`, value: product.sku }];
  (product.color_relation || []).slice(0, 4).forEach((cr) => {
    finishOptions.push({ label: `${cr.color} — ${cr.sku}`, value: cr.sku });
  });

  const pkgRows = (product.recommended_packages || []).length
    ? product.recommended_packages.map((pkg) => ({ label: pkg.name, value: pkg.skus.join(' · '), mono: true }))
    : [{ label: 'Multi-Family Kitchen Suite', value: 'LSIL6336F · LDP6810SS', mono: true }];
  const featureRows = (product.features || []).map((f) => ({ label: f.feature, value: f.description }));
  const unitP = effectiveUnitPrice(product);
  const rebate = (product.rebates || [])[0] || PROMO_REBATE_2026;

  const dataModel = {
    stage: 'inspect',
    selectedProduct: { sku: product.sku, name: product.name, finish: [selectedFinish || product.sku] },
    gallery
  };

  const components = [
    { id: 'root', component: 'Column', children: ['heroProduct', 'galCardWrap', 'finCard', 'tabsCard'] },
    {
      id: 'heroProduct',
      component: 'ProductCard',
      sku: product.sku,
      name: product.name,
      imageUrl: product.primary_image,
      statusLabel: `In Stock · ${product.category}`,
      priceLabel: `$${unitP.toLocaleString('en-US')} USD List`,
      streetLowLabel: product.retail_low_usd ? `${product.retail_source} Low $${Number(product.retail_low_usd).toLocaleString('en-US')}` : undefined,
      rebateLabel: rebate.name,
      specs: [
        { label: 'Cabinet W × D × H', value: `${product.width_in}" × ${product.depth_in}" × ${product.height_in}"` },
        { label: '90° Door Width', value: `${product.door_open_width_in || product.width_in}"` },
        { label: 'Freight / Energy', value: `${product.shipping_weight_lbs} lbs · ${product.energy_kwh_yr} kWh/yr` }
      ],
      actions: [
        { label: 'Configure USD Quote', variant: 'primary', actionName: 'select_product', context: { sku: product.sku } },
        { label: 'Compare Side-by-Side', variant: 'default', actionName: 'compare_models' },
        { label: 'Spec PDF ↗', variant: 'ghost', url: product.doc_url }
      ]
    },
    { id: 'galCardWrap', component: 'Card', child: 'galCol' },
    { id: 'galCol', component: 'Column', children: ['galHdr', 'galList'] },
    { id: 'galHdr', component: 'Text', text: `### Product & Clearance Gallery (${gallery.length} Views)`, variant: 'body' },
    { id: 'galList', component: 'List', direction: 'horizontal', children: { path: '/gallery', componentId: 'galCard' } },
    { id: 'galCard', component: 'Card', child: 'galImg' },
    { id: 'galImg', component: 'Image', url: { '@path': 'url' }, variant: 'mediumFeature', fit: 'contain' },
    { id: 'finCard', component: 'Card', child: 'finRow' },
    { id: 'finRow', component: 'Row', align: 'center', children: ['finPicker', 'finBtn'] },
    {
      id: 'finPicker',
      component: 'ChoicePicker',
      label: 'Finish Selection',
      variant: 'mutuallyExclusive',
      displayStyle: 'chips',
      value: { '@path': '/selectedProduct/finish' },
      options: finishOptions
    },
    {
      id: 'finBtn',
      component: 'Button',
      variant: 'default',
      child: 'finBtnTxt',
      action: { event: { name: 'switch_color', context: { sku: { '@path': '/selectedProduct/finish' } } } }
    },
    { id: 'finBtnTxt', component: 'Text', text: 'Switch Finish', variant: 'body' },
    { id: 'tabsCard', component: 'Card', child: 'detTabs' },
    {
      id: 'detTabs',
      component: 'Tabs',
      tabs: [
        { title: 'Install & Clearances', child: 'tabClearSpec' },
        { title: 'Matching Packages', child: 'tabFeatSpec' },
        { title: 'Rebates & Docs', child: 'tabRebateSpec' }
      ]
    },
    {
      id: 'tabClearSpec',
      component: 'SpecTable',
      title: 'Dimensions & Door-Swing Clearances',
      rows: [
        { label: 'Cabinet (W × D × H)', value: `${product.width_in}" × ${product.depth_in}" × ${product.height_in}"` },
        { label: 'Width (90° Door Open)', value: `${product.door_open_width_in || product.width_in}"` },
        { label: 'Depth (Door Open)', value: `${product.door_open_depth_in || product.depth_in}"` },
        { label: 'Installation Clearance', value: product.clearance_text, highlight: true },
        { label: 'Freight & Energy', value: `${product.shipping_weight_lbs} lbs · ${product.cubic_feet} ft³ · ${product.energy_kwh_yr} kWh/yr` }
      ]
    },
    {
      id: 'tabFeatSpec',
      component: 'SpecTable',
      title: 'Key Features & Recommended Kitchen Pairings',
      rows: [...featureRows, ...pkgRows]
    },
    {
      id: 'tabRebateSpec',
      component: 'SpecTable',
      title: 'Commercial Pricing & 2026 Promotion',
      badge: 'Active 2026',
      badgeTone: 'crimson',
      rows: [
        { label: 'Official List Price', value: `$${unitP.toLocaleString('en-US')} USD`, highlight: true },
        {
          label: `Lowest US Retail (${product.retail_source || 'Market'})`,
          value: product.retail_low_usd ? `$${Number(product.retail_low_usd).toLocaleString('en-US')} USD` : 'Commercial Direct Quote',
          tone: 'positive'
        },
        { label: 'Active Promotion', value: rebate.name, tone: 'accent' },
        { label: 'Promotion Window', value: `Through ${rebate.end_date}` }
      ],
      footerNote: rebate.promo_message,
      actions: [{ label: 'Open Official Spec PDF ↗', variant: 'primary', url: product.doc_url }]
    }
  ];

  return [
    { version: '1.0', createSurface: { surfaceId, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
    { version: '1.0', updateDataModel: { surfaceId, path: '/', value: dataModel } },
    { version: '1.0', updateComponents: { surfaceId, components } }
  ];
}

export function buildUc7CompareSurface(products, surfaceId = UC7_SURFACE_ID) {
  const top = products.slice(0, 3);
  if (!top.length) return buildUc7DiscoverySurface(UC7_NA_LG_CATALOG, {}, null, surfaceId);

  const models = top.map((p) => ({
    sku: p.sku,
    name: p.name,
    imageUrl: p.primary_image,
    priceLabel: `$${effectiveUnitPrice(p).toLocaleString('en-US')} USD`,
    streetLowLabel: p.retail_low_usd ? `${p.retail_source} Low $${Number(p.retail_low_usd).toLocaleString('en-US')}` : 'Commercial Direct',
    primaryAction: { label: `Quote ${p.sku}`, variant: 'primary', actionName: 'select_product', context: { sku: p.sku } }
  }));

  const rows = [
    { label: 'Cabinet Width & Depth', values: top.map((p) => `${p.width_in}" W × ${p.depth_in}" D`) },
    { label: '90° Door Open Width', values: top.map((p) => `${p.door_open_width_in || p.width_in}"`), highlightIndex: 0 },
    { label: 'Required Clearance', values: top.map((p) => p.clearance_text || 'Standard') },
    { label: 'Annual Energy Draw', values: top.map((p) => `${p.energy_kwh_yr} kWh/yr`) },
    { label: 'Certifications', values: top.map((p) => (p.certifications || []).join(' · ') || 'Commercial Standard') },
    { label: '2026 ThinQ Rebate', values: top.map((p) => ((p.rebates || []).length ? '2-Yr Extended Warranty' : 'Standard')) }
  ];

  const components = [
    { id: 'root', component: 'Column', children: ['cmpHdr', 'cmpMatrix', 'cmpBackRow'] },
    {
      id: 'cmpHdr',
      component: 'SectionHeader',
      eyebrow: 'Engineering Matrix',
      title: 'Side-by-Side Commercial Model Comparison',
      subtitle: 'Aligned cabinet footprints, 90° door clearances, street benchmarks, and ENERGY STAR ratings.',
      badge: `${top.length} Models`,
      badgeTone: 'indigo'
    },
    { id: 'cmpMatrix', component: 'ComparisonMatrix', models, rows },
    {
      id: 'cmpBackRow',
      component: 'InteractivePromptGrid',
      items: [
        { title: 'Back to Catalog Matches', badge: 'Discover', description: 'Adjust category, budget, or ADA filters.', actionName: 'reset_workspace' },
        { title: `Inspect ${top[0].sku} Gallery`, badge: 'Specs', description: 'View gallery images and matching packages.', actionName: 'inspect_product', context: { sku: top[0].sku } }
      ]
    }
  ];

  return [
    { version: '1.0', createSurface: { surfaceId, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
    { version: '1.0', updateDataModel: { surfaceId, path: '/', value: { stage: 'compare' } } },
    { version: '1.0', updateComponents: { surfaceId, components } }
  ];
}

export function buildUc7QuoteSurface(product, quoteData, surfaceId = UC7_SURFACE_ID) {
  const dataModel = {
    stage: 'quote',
    selectedProduct: {
      sku: product.sku,
      name: product.name,
      imageUrl: product.primary_image,
      msrpUsd: quoteData.unitMsrpUsd
    },
    quoteForm: {
      units: quoteData.units,
      installPlan: [quoteData.installPlan],
      warrantyPlan: [quoteData.warrantyPlan],
      includeSiteSurvey: quoteData.includeSiteSurvey
    },
    quote: quoteData
  };

  const totalFormatted = `$${Number(quoteData.totalUsd).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD`;
  const netPerUnit = `$${Number(quoteData.effectiveUnitPriceUsd).toLocaleString('en-US', { minimumFractionDigits: 2 })}/u`;
  const rebateTitle = quoteData.activeRebateName || PROMO_REBATE_2026.name;

  const components = [
    { id: 'root', component: 'Column', children: ['quoteHdr', 'quoteKpi', 'quoteSplitRow'] },
    {
      id: 'quoteHdr',
      component: 'ProductCard',
      sku: product.sku,
      name: product.name,
      imageUrl: product.primary_image,
      statusLabel: `${quoteData.units} Units · ${quoteData.discountRatePct}% Tier`,
      priceLabel: totalFormatted,
      streetLowLabel: quoteData.retailLowUsd ? `${quoteData.retailSource} Low $${Number(quoteData.retailLowUsd).toLocaleString('en-US')}/u` : undefined,
      rebateLabel: rebateTitle
    },
    {
      id: 'quoteKpi',
      component: 'KpiStrip',
      items: [
        { label: 'Estimated Total (USD)', value: `$${Number(quoteData.totalUsd).toLocaleString('en-US', { minimumFractionDigits: 2 })}`, delta: 'Valid 30 Days', tone: 'accent' },
        { label: 'Volume Tier Savings', value: `-$${Number(quoteData.discountUsd).toLocaleString('en-US')}`, delta: `${quoteData.discountRatePct}% Off`, tone: 'positive' },
        { label: 'Equipment Net / Unit', value: netPerUnit, delta: `${quoteData.units} Units`, tone: 'neutral' },
        { label: 'Fleet Freight & Energy', value: `${Number(quoteData.totalShippingWeightLbs).toLocaleString('en-US')} lbs`, delta: `$${Number(quoteData.annualEnergyCostUsd).toLocaleString('en-US')}/yr`, tone: 'neutral' }
      ]
    },
    { id: 'quoteSplitRow', component: 'Row', align: 'stretch', children: ['simCard', 'summaryTable'] },
    { id: 'simCard', component: 'Card', child: 'simCol' },
    { id: 'simCol', component: 'Column', children: ['simHdr', 'unitsSlider', 'installPicker', 'warrantyPicker', 'surveyBox', 'recalcBtn'] },
    { id: 'simHdr', component: 'Text', text: '### Project Configuration', variant: 'body' },
    {
      id: 'unitsSlider',
      component: 'Slider',
      label: 'Project Quantity (Units)',
      min: 1,
      max: 100,
      steps: 99,
      value: { '@path': '/quoteForm/units' }
    },
    {
      id: 'installPicker',
      component: 'ChoicePicker',
      label: 'Install Plan',
      variant: 'mutuallyExclusive',
      displayStyle: 'chips',
      value: { '@path': '/quoteForm/installPlan' },
      options: [
        { label: 'Drop Ship ($0)', value: 'drop_ship' },
        { label: 'Standard ($145/u)', value: 'standard' },
        { label: 'White Glove ($240/u)', value: 'white_glove' }
      ]
    },
    {
      id: 'warrantyPicker',
      component: 'ChoicePicker',
      label: 'Commercial Warranty',
      variant: 'mutuallyExclusive',
      displayStyle: 'chips',
      value: { '@path': '/quoteForm/warrantyPlan' },
      options: [
        { label: '1-Yr Included', value: 'standard_1yr' },
        { label: 'Pro 3-Yr ($85/u)', value: 'pro_3yr' },
        { label: 'Pro 5-Yr ($160/u)', value: 'pro_5yr' }
      ]
    },
    {
      id: 'surveyBox',
      component: 'CheckBox',
      label: 'Include Commercial Site Survey ($250)',
      value: { '@path': '/quoteForm/includeSiteSurvey' }
    },
    {
      id: 'recalcBtn',
      component: 'Button',
      variant: 'default',
      child: 'recalcTxt',
      action: {
        event: {
          name: 'recalculate_quote',
          context: {
            sku: { '@path': '/selectedProduct/sku' },
            units: { '@path': '/quoteForm/units' },
            installPlan: { '@path': '/quoteForm/installPlan' },
            warrantyPlan: { '@path': '/quoteForm/warrantyPlan' },
            includeSiteSurvey: { '@path': '/quoteForm/includeSiteSurvey' }
          }
        }
      }
    },
    { id: 'recalcTxt', component: 'Text', text: 'Recalculate Quote', variant: 'body' },
    {
      id: 'summaryTable',
      component: 'SpecTable',
      title: 'USD Quote & TCO Breakdown',
      subtitle: 'Direct commercial pricing vs. retail benchmark',
      badge: `${quoteData.discountRatePct}% Tier`,
      badgeTone: 'emerald',
      rows: [
        { label: 'Equipment List', value: `$${Number(quoteData.equipmentListUsd).toLocaleString('en-US')}` },
        { label: `${quoteData.discountRatePct}% Tier Discount`, value: `-$${Number(quoteData.discountUsd).toLocaleString('en-US')}`, tone: 'positive' },
        { label: 'Net Equipment', value: `$${Number(quoteData.equipmentNetUsd).toLocaleString('en-US')}` },
        { label: 'Commercial Installation', value: `$${Number(quoteData.installFeeUsd).toLocaleString('en-US')}` },
        { label: 'Extended Warranty', value: `$${Number(quoteData.warrantyFeeUsd).toLocaleString('en-US')}` },
        { label: 'Technical Site Survey', value: `$${Number(quoteData.surveyFeeUsd).toLocaleString('en-US')}` },
        { label: 'Estimated Tax (8.25%)', value: `$${Number(quoteData.taxUsd).toLocaleString('en-US', { minimumFractionDigits: 2 })}` },
        { label: 'Total Project Quote (USD)', value: totalFormatted, highlight: true, tone: 'accent' }
      ],
      footerNote: `Logistics: ${Number(quoteData.totalShippingWeightLbs).toLocaleString('en-US')} lbs · ${quoteData.totalCubicFeet} ft³ · Promotion: ${rebateTitle}`,
      actions: [
        { label: 'Schedule Consultation', variant: 'primary', actionName: 'open_booking', context: { sku: product.sku } },
        { label: 'Inspect Specs', variant: 'ghost', actionName: 'inspect_product', context: { sku: product.sku } }
      ]
    }
  ];

  return [
    { version: '1.0', createSurface: { surfaceId, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
    { version: '1.0', updateDataModel: { surfaceId, path: '/', value: dataModel } },
    { version: '1.0', updateComponents: { surfaceId, components } }
  ];
}

export function buildUc7BookingSurface(product, quoteData, bookingConfirmed = null, surfaceId = UC7_SURFACE_ID) {
  const dataModel = {
    stage: 'book',
    selectedProduct: { sku: product.sku, name: product.name, imageUrl: product.primary_image },
    quote: quoteData,
    bookingForm: {
      company: bookingConfirmed?.company || '',
      contactName: bookingConfirmed?.contactName || '',
      email: bookingConfirmed?.email || '',
      preferredDate: bookingConfirmed?.preferredDate || '',
      channel: [bookingConfirmed?.channel || 'onsite']
    },
    confirmation: bookingConfirmed || {}
  };

  const totalStr = `$${Number(quoteData.totalUsd).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD`;

  if (bookingConfirmed) {
    const components = [
      { id: 'root', component: 'Column', children: ['confHdr', 'confKpi', 'confReceipt', 'confNext'] },
      {
        id: 'confHdr',
        component: 'SectionHeader',
        eyebrow: 'Commercial Consultation Confirmed',
        title: `Booking Receipt · ${bookingConfirmed.bookingId}`,
        subtitle: `Assigned to LG North America Commercial Engineering Desk for ${bookingConfirmed.company}.`,
        badge: 'Confirmed',
        badgeTone: 'emerald'
      },
      {
        id: 'confKpi',
        component: 'KpiStrip',
        items: [
          { label: 'Booking ID', value: bookingConfirmed.bookingId, delta: bookingConfirmed.channel, tone: 'positive' },
          { label: 'Locked Quote Ref', value: bookingConfirmed.quoteId, delta: '30-Day Lock', tone: 'neutral' },
          { label: 'Locked Total', value: totalStr, delta: `${quoteData.units} Units`, tone: 'accent' }
        ]
      },
      {
        id: 'confReceipt',
        component: 'SpecTable',
        title: 'Consultation & Engineering Packet Summary',
        badge: product.sku,
        badgeTone: 'indigo',
        rows: [
          { label: 'Booking ID', value: bookingConfirmed.bookingId, mono: true },
          { label: 'Quote Reference', value: bookingConfirmed.quoteId, mono: true },
          { label: 'Model / Quantity', value: `${product.name} (${quoteData.units} Units)` },
          { label: 'Company', value: bookingConfirmed.company },
          { label: 'Primary Contact', value: `${bookingConfirmed.contactName} (${bookingConfirmed.email})` },
          { label: 'Consultation Channel', value: bookingConfirmed.channel },
          { label: 'Scheduled Date', value: bookingConfirmed.preferredDate || 'Next Business Day' },
          { label: 'Total Project Quote', value: totalStr, highlight: true, tone: 'accent' }
        ],
        footerNote: `Calendar invitation & PDF quote packet (${bookingConfirmed.quoteId}) prepared for ${bookingConfirmed.email}.`,
        actions: [
          { label: 'Start New Inquiry', variant: 'primary', actionName: 'reset_workspace' },
          { label: 'Adjust Quote Options', variant: 'default', actionName: 'select_product', context: { sku: product.sku } }
        ]
      },
      {
        id: 'confNext',
        component: 'InteractivePromptGrid',
        title: 'Recommended Follow-Up',
        items: [
          { title: 'Compare Companion Ranges & Dishwashers', badge: 'Suite', description: 'Explore ADA kitchen suites in PrintProof® Stainless.', prompt: 'Show ADA electric ranges and quiet dishwashers for the same project' },
          { title: 'Return to Catalog Discovery', badge: 'Explore', description: 'Start a fresh specification query across 40 LG models.', actionName: 'reset_workspace' }
        ]
      }
    ];

    return [
      { version: '1.0', createSurface: { surfaceId, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
      { version: '1.0', updateDataModel: { surfaceId, path: '/', value: dataModel } },
      { version: '1.0', updateComponents: { surfaceId, components } }
    ];
  }

  const components = [
    { id: 'root', component: 'Column', children: ['bookProduct', 'bookSplitRow'] },
    {
      id: 'bookProduct',
      component: 'ProductCard',
      sku: product.sku,
      name: `${product.name} · ${quoteData.units} Units`,
      imageUrl: product.primary_image,
      statusLabel: `${quoteData.discountRatePct}% Commercial Tier`,
      priceLabel: `Locked Total: ${totalStr}`
    },
    { id: 'bookSplitRow', component: 'Row', align: 'stretch', children: ['bookFormCard', 'slaTable'] },
    { id: 'bookFormCard', component: 'Card', child: 'bookFormCol' },
    { id: 'bookFormCol', component: 'Column', children: ['bookFormHdr', 'compField', 'nameField', 'emailField', 'dateField', 'channelPicker', 'submitBookBtn'] },
    { id: 'bookFormHdr', component: 'Text', text: '### Schedule B2B Consultation\nConfirm delivery staging, alcove clearances, and commercial PO terms.', variant: 'body' },
    {
      id: 'compField',
      component: 'TextField',
      label: 'Company',
      placeholder: 'e.g. Oakridge Senior Living Partners LLC',
      value: { '@path': '/bookingForm/company' },
      '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/bookingForm/company' } } }, message: 'Company name is required.' }]
    },
    {
      id: 'nameField',
      component: 'TextField',
      label: 'Contact Name',
      placeholder: 'Full name',
      value: { '@path': '/bookingForm/contactName' },
      '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/bookingForm/contactName' } } }, message: 'Contact name is required.' }]
    },
    {
      id: 'emailField',
      component: 'TextField',
      label: 'Email',
      placeholder: 'buyer@company.com',
      value: { '@path': '/bookingForm/email' },
      '@checks': [
        { condition: { '@call': 'required', args: { value: { '@path': '/bookingForm/email' } } }, message: 'Work email is required.' },
        { condition: { '@call': 'email', args: { value: { '@path': '/bookingForm/email' } } }, message: 'Enter a valid email address.' }
      ]
    },
    {
      id: 'dateField',
      component: 'DateTimeInput',
      label: 'Preferred Date',
      enableDate: true,
      enableTime: false,
      value: { '@path': '/bookingForm/preferredDate' }
    },
    {
      id: 'channelPicker',
      component: 'ChoicePicker',
      label: 'Consultation Channel',
      variant: 'mutuallyExclusive',
      displayStyle: 'chips',
      value: { '@path': '/bookingForm/channel' },
      options: [
        { label: 'On-Site', value: 'onsite' },
        { label: 'Video', value: 'virtual' },
        { label: 'Showroom', value: 'showroom' }
      ]
    },
    {
      id: 'submitBookBtn',
      component: 'Button',
      variant: 'primary',
      child: 'submitBookTxt',
      action: {
        event: {
          name: 'submit_booking',
          context: {
            sku: { '@path': '/selectedProduct/sku' },
            company: { '@path': '/bookingForm/company' },
            contactName: { '@path': '/bookingForm/contactName' },
            email: { '@path': '/bookingForm/email' },
            preferredDate: { '@path': '/bookingForm/preferredDate' },
            channel: { '@path': '/bookingForm/channel' }
          }
        }
      }
    },
    { id: 'submitBookTxt', component: 'Text', text: 'Confirm Consultation', variant: 'body' },
    {
      id: 'slaTable',
      component: 'SpecTable',
      title: 'LG Pro B2B Engineering SLA',
      badge: 'Included',
      badgeTone: 'indigo',
      rows: [
        { label: 'Clearance Audit', value: '90° door-swing & alcove check' },
        { label: 'Freight Staging', value: `${Number(quoteData.totalShippingWeightLbs).toLocaleString('en-US')} lbs dock plan` },
        { label: 'Price Protection', value: '30-day locked USD commercial quote' },
        { label: '2026 Promotion', value: quoteData.activeRebateName || PROMO_REBATE_2026.name, tone: 'accent' }
      ],
      actions: [{ label: 'Adjust Quote', variant: 'ghost', actionName: 'select_product', context: { sku: product.sku } }]
    }
  ];

  return [
    { version: '1.0', createSurface: { surfaceId, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
    { version: '1.0', updateDataModel: { surfaceId, path: '/', value: dataModel } },
    { version: '1.0', updateComponents: { surfaceId, components } }
  ];
}

export function createUc7LocalEngine() {
  const COMPETITOR_BRANDS = [
    ['ge profile', 'GE Profile'],
    ['ge', 'GE'],
    ['samsung', 'Samsung'],
    ['bosch', 'Bosch'],
    ['whirlpool', 'Whirlpool'],
    ['frigidaire', 'Frigidaire'],
    ['kitchenaid', 'KitchenAid']
  ];
  const OUT_OF_SCOPE_TOKENS = ['television', 'oled tv', 'qned tv', 'tv ', 'tvs', 'hvac', 'air conditioner', 'ptac', 'vrf', 'vacuum', 'laptop', 'monitor', 'blender', 'espresso'];

  const createDefaultEngineState = () => ({
    stage: 'concierge',
    selectedSku: 'LRSXC2306S',
    candidateSkus: ['LRSXC2306S', 'CBIH3013BE', 'LDNTH862S'],
    units: 10,
    installPlan: 'standard',
    warrantyPlan: 'standard_1yr',
    includeSiteSurvey: false,
    lastQuote: null,
    bookingCounter: 100,
    activeSlots: {},
    history: []
  });

  const state = createDefaultEngineState();

  const findProduct = (sku) =>
    UC7_NA_LG_CATALOG.find((p) => p.sku.toUpperCase() === String(sku || '').toUpperCase()) || UC7_NA_LG_CATALOG[0];

  const recordHistory = (user, stage) => {
    state.history = [...state.history, { user, stage }].slice(-6);
  };

  return {
    getState: () => ({ ...state, activeSlots: { ...state.activeSlots }, history: [...state.history] }),
    handlePrompt(message) {
      const text = String(message || '').trim();
      const lower = text.toLowerCase();

      const skuTokens = text.toUpperCase().match(/\b[A-Z0-9]{6,18}\b/g) || [];
      const compSku = skuTokens.find((t) => UC7_COMPETITOR_REFS[t]);
      const lgSkus = [];
      for (const token of skuTokens) {
        if (UC7_NA_LG_CATALOG.some((p) => p.sku === token) && !lgSkus.includes(token)) {
          lgSkus.push(token);
        }
      }
      const ordMatch = lower.match(/\b(first|1st|second|2nd|third|3rd)\b/);
      let resolvedSku = lgSkus[0];
      if (!resolvedSku && ordMatch) {
        const tok = ordMatch[1];
        const ordIdx = (tok === 'first' || tok === '1st') ? 0 : ((tok === 'second' || tok === '2nd') ? 1 : 2);
        if (state.candidateSkus[ordIdx]) resolvedSku = state.candidateSkus[ordIdx];
      }

      const categories = [];
      if (lower.includes('fridge') || lower.includes('refrigerat') || lower.includes('counter-depth')) categories.push('Refrigeration');
      if (lower.includes('range') || lower.includes('cook') || lower.includes('hood') || lower.includes('induction') || lower.includes('oven') || lower.includes('dual fuel')) categories.push('Cooking');
      if (/\bwash(?:er|ers|tower|combo|ing)?\b/.test(lower) || lower.includes('dryer') || lower.includes('laundry') || lower.includes('stackable') || lower.includes('styler') || lower.includes('heat pump') || lower.includes('ventless') || lower.includes('no exterior dryer duct')) categories.push('Washers & Dryers');
      if (lower.includes('dishwash') || lower.includes('dba') || lower.includes('quadwash') || lower.includes('truesteam')) categories.push('Dishwashers');

      const priceMatch = text.match(/(?:under|below|max|<=?|\$)\s*\$?\s*([0-9][0-9,]*)/i);
      const widthMatch = text.match(/(\d{2}(?:\.\d+)?)\s*(?:-?\s*inch|in\b|")/i);
      const dbaMatch = text.match(/(\d{2})\s*dba\b/i);
      const unitMatch = text.match(/(\d{1,4})\s*(?:-?\s*unit|units|rooms|apartments|suites)/i)
        || text.match(/\b(\d{1,4})\s+(?:[a-z0-9-]+\s+){0,3}?(?:refrigerators?|fridges?|ranges?|cooktops?|ovens?|dishwashers?|washers?|dryers?)\b/i);

      const brandMatch = COMPETITOR_BRANDS.find(([alias]) => new RegExp(`\\b${alias}\\b`, 'i').test(lower));
      const competitorBrand = brandMatch ? brandMatch[1] : '';

      const fuelType = lower.includes('induction') || lower.includes('all-electric') ? 'induction' : (lower.includes('dual fuel') ? 'dual fuel' : '');
      const ventingType = (lower.includes('ventless') || lower.includes('heat pump') || lower.includes('no exterior dryer duct') || lower.includes('no duct')) ? 'ventless' : '';
      const maxNoiseDba = dbaMatch ? Number(dbaMatch[1]) : ((lower.includes('ultra-quiet') || lower.includes('whisper quiet')) && categories.includes('Dishwashers') ? 42 : undefined);
      const hasClearanceCue = /\b(clearance|alcove|door[\s-]?swing|90[\s-]*(?:deg|degree)|cut[\s-]?out|counter[\s-]?depth|zero[\s-]?clearance|depth|hinge)\b/i.test(lower);
      const hasTcoCue = /\b(tco|total cost|5[\s-]?year|energy cost|kwh|volume tier|fleet cost)\b/i.test(lower);

      const hasInScopeSignal = Boolean(categories.length || lgSkus.length || compSku || competitorBrand || fuelType || ventingType);
      if (!hasInScopeSignal && OUT_OF_SCOPE_TOKENS.some((t) => lower.includes(t))) {
        state.stage = 'out_of_scope';
        recordHistory(text, 'out_of_scope');
        const facets = probeLocalFacets({});
        return {
          stage: 'out_of_scope',
          surfaceType: 'Catalog Scope',
          dataSource: 'Catalog Scope Guard',
          reply: 'This studio covers LG North America commercial Refrigeration, Cooking, Washers & Dryers, and Dishwashers. Choose a supported appliance category below.',
          a2ui_messages: buildUc7OutOfScopeSurface(text, facets)
        };
      }

      const prevSlots = { ...state.activeSlots };
      const switchingCat = categories.length && prevSlots.categories?.length && categories.join(',') !== prevSlots.categories.join(',');
      const mergedSlots = {
        categories: categories.length ? categories : (prevSlots.categories || []),
        maxPriceUsd: priceMatch ? Number(priceMatch[1].replace(/,/g, '')) : (switchingCat ? undefined : prevSlots.maxPriceUsd),
        widthIn: widthMatch ? Number(widthMatch[1]) : (switchingCat ? undefined : prevSlots.widthIn),
        energyStarOnly: lower.includes('energy star') || (!switchingCat && Boolean(prevSlots.energyStarOnly)),
        adaOnly: lower.includes('ada') || lower.includes('senior') || (!switchingCat && Boolean(prevSlots.adaOnly)),
        builtInOnly: lower.includes('built-in') || lower.includes('counter-depth') || lower.includes('zero clearance') || (!switchingCat && Boolean(prevSlots.builtInOnly)),
        fuelType: fuelType || (switchingCat ? '' : (prevSlots.fuelType || '')),
        ventingType: ventingType || (switchingCat ? '' : (prevSlots.ventingType || '')),
        maxNoiseDba: maxNoiseDba ?? (switchingCat ? undefined : prevSlots.maxNoiseDba),
        competitorBrand: competitorBrand || prevSlots.competitorBrand || '',
        units: unitMatch ? Number(unitMatch[1]) : (prevSlots.units || state.units)
      };
      state.activeSlots = mergedSlots;

      if (compSku || (competitorBrand && (lower.includes('equivalent') || lower.includes('replace') || lower.includes('upgrade') || lower.includes('for our') || lower.includes('match') || lower.includes('vs')))) {
        const comp = compSku
          ? UC7_COMPETITOR_REFS[compSku]
          : Object.values(UC7_COMPETITOR_REFS).find((c) => c.brand_name === competitorBrand && (!mergedSlots.categories.length || mergedSlots.categories.includes(c.category)))
            || Object.values(UC7_COMPETITOR_REFS).find((c) => c.brand_name === competitorBrand)
            || UC7_COMPETITOR_REFS.GNE27JYMFS;
        const matches = searchLocalLgCatalog({ categories: [comp.category], widthIn: comp.width_in }, 4);
        state.stage = 'discover';
        state.candidateSkus = matches.map((p) => p.sku);
        recordHistory(text, 'discover');
        return {
          stage: 'discover',
          surfaceType: 'Competitor Crosswalk',
          dataSource: `Local ${comp.brand_name} Ref + LG Master`,
          reply: `Matched ${comp.brand_name} ${comp.sku} (${comp.width_in}" W) to ${matches.length} equivalent/upgrade LG models.`,
          a2ui_messages: buildUc7DiscoverySurface(matches, { categories: [comp.category], showClearanceDiagram: hasClearanceCue, widthIn: comp.width_in }, comp)
        };
      }

      if (lower.includes('book') || lower.includes('consult') || lower.includes('schedule')) {
        const prod = findProduct(resolvedSku || state.selectedSku);
        const quote = state.lastQuote || calculateUc7B2bQuote(prod, state);
        state.stage = 'book';
        state.selectedSku = prod.sku;
        state.lastQuote = quote;
        recordHistory(text, 'book');
        return {
          stage: 'book',
          dataSource: 'Local Preset Flow',
          reply: `Opened B2B consultation form for ${prod.sku} (${quote.units} units).`,
          a2ui_messages: buildUc7BookingSurface(prod, quote)
        };
      }

      if (lower.includes('quote') || lower.includes('multi-family') || lower.includes('units') || lower.includes('rebate') || lower.includes('street price')) {
        const units = unitMatch ? Number(unitMatch[1]) : 25;
        const prod = findProduct(resolvedSku || state.selectedSku);
        const quote = calculateUc7B2bQuote(prod, { ...state, units });
        state.stage = 'quote';
        state.selectedSku = prod.sku;
        state.units = units;
        state.lastQuote = quote;
        recordHistory(text, 'quote');
        return {
          stage: 'quote',
          dataSource: 'Local Deterministic Quote & TCO Engine',
          reply: `Generated ${units}-unit USD quote for ${prod.sku}: $${quote.totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })} USD.`,
          a2ui_messages: buildUc7QuoteSurface(prod, quote)
        };
      }

      if (lower.includes('inspect') || lower.includes('gallery') || lower.includes('package') || lower.includes('finish')) {
        const prod = findProduct(resolvedSku || state.selectedSku);
        state.stage = 'inspect';
        state.selectedSku = prod.sku;
        recordHistory(text, 'inspect');
        return {
          stage: 'inspect',
          dataSource: 'Local Deep-Richness Catalog',
          reply: `Opened photo gallery, finish variants, clearances, packages, and 2026 rebate for ${prod.sku}.`,
          a2ui_messages: buildUc7ProductDetailSurface(prod)
        };
      }

      if (lower.includes('compare') || lower.includes('side by side')) {
        const prods = lgSkus.length >= 2
          ? lgSkus.slice(0, 3).map(findProduct)
          : searchLocalLgCatalog({ categories: mergedSlots.categories.length ? mergedSlots.categories : ['Refrigeration'] }, 3);
        state.stage = 'compare';
        state.candidateSkus = prods.map((p) => p.sku);
        recordHistory(text, 'compare');
        return {
          stage: 'compare',
          dataSource: 'Local NA LG Catalog',
          reply: `Comparing ${prods.length} LG models side by side across dimensions and clearances.`,
          a2ui_messages: buildUc7CompareSurface(prods)
        };
      }

      const hasNarrowFilter = Boolean(
        mergedSlots.categories.length
        || mergedSlots.maxPriceUsd
        || mergedSlots.widthIn
        || mergedSlots.energyStarOnly
        || mergedSlots.adaOnly
        || mergedSlots.fuelType
        || mergedSlots.ventingType
        || mergedSlots.maxNoiseDba
      );

      if (!hasNarrowFilter && !resolvedSku) {
        state.stage = 'clarify';
        recordHistory(text, 'clarify');
        const facets = probeLocalFacets({});
        return {
          stage: 'clarify',
          surfaceType: 'Guided Intake',
          dataSource: 'Guided Scope Builder',
          reply: 'Let us narrow your commercial appliance scope. Pick a category, compliance goal, or budget below.',
          a2ui_messages: buildUc7ClarificationSurface(mergedSlots, facets)
        };
      }

      const exactMatches = filterLocalLgCatalog(mergedSlots);
      const facets = probeLocalFacets(mergedSlots);
      if (!exactMatches.length) {
        const closest = searchLocalLgCatalog(mergedSlots, 3);
        const relaxedFields = [];
        if (mergedSlots.maxPriceUsd) relaxedFields.push('Budget cap');
        if (mergedSlots.adaOnly) relaxedFields.push('ADA compliance');
        if (mergedSlots.maxNoiseDba) relaxedFields.push('Max dBA noise');
        if (mergedSlots.widthIn) relaxedFields.push('Cabinet width');
        state.stage = 'tradeoff';
        state.candidateSkus = closest.map((p) => p.sku);
        recordHistory(text, 'tradeoff');
        return {
          stage: 'tradeoff',
          surfaceType: 'Spec Trade-Off',
          dataSource: 'Local Trade-Off Advisor',
          reply: `0 exact matches satisfy all constraints simultaneously (${relaxedFields.join(', ') || 'combined filters'}). Review the closest verified LG models below.`,
          a2ui_messages: buildUc7TradeoffSurface(closest, mergedSlots, relaxedFields, facets)
        };
      }

      const items = exactMatches.slice(0, 5);
      state.stage = 'discover';
      state.candidateSkus = items.map((p) => p.sku);
      recordHistory(text, 'discover');
      const discoverCriteria = {
        ...mergedSlots,
        units: mergedSlots.units,
        showClearanceDiagram: hasClearanceCue,
        showTcoChart: hasTcoCue || Boolean(unitMatch)
      };
      const surfType = hasTcoCue ? 'TCO & Volume Analysis' : (hasClearanceCue ? 'Clearance Blueprint' : 'Product Discovery');
      return {
        stage: 'discover',
        surfaceType: surfType,
        dataSource: 'Local NA LG Catalog',
        reply: `Showing ${items.length} verified LG North America B2B models matching your criteria.`,
        a2ui_messages: buildUc7DiscoverySurface(items, discoverCriteria)
      };
    },
    handleAction(action) {
      const name = String(action?.name || '');
      const ctx = action?.context || {};

      if (name === 'apply_filters') {
        const criteria = {
          categories: Array.isArray(ctx.categories) ? ctx.categories : [],
          maxPriceUsd: Number(ctx.maxBudget || 4500),
          energyStarOnly: Boolean(ctx.energyStarOnly),
          adaOnly: Boolean(ctx.adaOnly)
        };
        const items = searchLocalLgCatalog(criteria, 5);
        state.stage = 'discover';
        state.candidateSkus = items.map((p) => p.sku);
        return {
          stage: 'discover',
          dataSource: 'Local NA LG Catalog',
          reply: `Filtered LG catalog to ${items.length} matching models.`,
          a2ui_messages: buildUc7DiscoverySurface(items, criteria)
        };
      }

      if (name === 'inspect_product' || name === 'switch_color') {
        const rawSku = Array.isArray(ctx.sku) ? ctx.sku[0] : ctx.sku;
        const skuStr = String(rawSku || state.selectedSku);
        const prod = UC7_NA_LG_CATALOG.find((p) => p.sku.toUpperCase() === skuStr.toUpperCase()) || findProduct(state.selectedSku);
        state.stage = 'inspect';
        state.selectedSku = prod.sku;
        return {
          stage: 'inspect',
          dataSource: 'Local Deep-Richness Catalog',
          reply: `Loaded gallery, clearances, packages, and 2026 rebate for ${skuStr}.`,
          a2ui_messages: buildUc7ProductDetailSurface(prod, UC7_SURFACE_ID, skuStr)
        };
      }

      if (name === 'compare_models') {
        const prods = state.candidateSkus.map(findProduct).slice(0, 3);
        state.stage = 'compare';
        return {
          stage: 'compare',
          dataSource: 'Local NA LG Catalog',
          reply: `Comparing ${prods.length} LG models side by side.`,
          a2ui_messages: buildUc7CompareSurface(prods)
        };
      }

      if (name === 'select_product' || name === 'recalculate_quote') {
        const prod = findProduct(ctx.sku || state.selectedSku);
        const installPlan = Array.isArray(ctx.installPlan) ? ctx.installPlan[0] : (ctx.installPlan || state.installPlan);
        const warrantyPlan = Array.isArray(ctx.warrantyPlan) ? ctx.warrantyPlan[0] : (ctx.warrantyPlan || state.warrantyPlan);
        const units = Number(ctx.units ?? state.units) || 10;
        const includeSiteSurvey = ctx.includeSiteSurvey !== undefined ? Boolean(ctx.includeSiteSurvey) : state.includeSiteSurvey;
        const quote = calculateUc7B2bQuote(prod, { units, installPlan, warrantyPlan, includeSiteSurvey });
        state.stage = 'quote';
        state.selectedSku = prod.sku;
        state.units = units;
        state.installPlan = installPlan;
        state.warrantyPlan = warrantyPlan;
        state.includeSiteSurvey = includeSiteSurvey;
        state.lastQuote = quote;
        return {
          stage: 'quote',
          dataSource: 'Local Deterministic Quote & TCO Engine',
          reply: `Quote for ${prod.sku} (${units} units): $${quote.totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })} USD.`,
          a2ui_messages: buildUc7QuoteSurface(prod, quote)
        };
      }

      if (name === 'open_booking') {
        const prod = findProduct(ctx.sku || state.selectedSku);
        const quote = state.lastQuote || calculateUc7B2bQuote(prod, state);
        state.stage = 'book';
        state.selectedSku = prod.sku;
        state.lastQuote = quote;
        return {
          stage: 'book',
          dataSource: 'Local Preset Flow',
          reply: `Opened B2B consultation scheduling for ${prod.sku}.`,
          a2ui_messages: buildUc7BookingSurface(prod, quote)
        };
      }

      if (name === 'submit_booking') {
        const prod = findProduct(ctx.sku || state.selectedSku);
        const quote = state.lastQuote || calculateUc7B2bQuote(prod, state);
        state.bookingCounter += 1;
        const channel = Array.isArray(ctx.channel) ? ctx.channel[0] : (ctx.channel || 'onsite');
        const confirmed = {
          bookingId: `BK-LG-${state.bookingCounter}`,
          quoteId: `QT-LG-${state.bookingCounter}`,
          company: String(ctx.company || '').trim() || 'Commercial Client',
          contactName: String(ctx.contactName || '').trim() || 'Procurement Lead',
          email: String(ctx.email || '').trim() || 'buyer@example.com',
          preferredDate: String(ctx.preferredDate || '').trim(),
          channel
        };
        state.stage = 'book';
        return {
          stage: 'book',
          dataSource: 'Local Booking Receipt',
          reply: `Confirmed consultation ${confirmed.bookingId} (Quote ${confirmed.quoteId}).`,
          a2ui_messages: buildUc7BookingSurface(prod, quote, confirmed)
        };
      }

      const fresh = createDefaultEngineState();
      Object.assign(state, fresh);
      return {
        stage: 'concierge',
        surfaceType: 'Concierge',
        dataSource: 'Local NA LG Catalog',
        reply: 'Workspace reset to LG North America B2B Concierge.',
        a2ui_messages: buildUc7ConciergeSurface()
      };
    }
  };
}

export function parseUc7SseBuffer(buffer, onEvent) {
  const normalized = String(buffer || '').replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';

  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = 'message';
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (!dataLines.length) continue;
    const rawData = dataLines.join('\n');
    try {
      onEvent({ event: eventName, data: JSON.parse(rawData) });
    } catch {
      onEvent({ event: eventName, data: { raw: rawData } });
    }
  }
  return remainder;
}

export function createUc7LiveClient({ apiBaseUrl, fetchImpl = globalThis.fetch, getIdToken }) {
  const base = String(apiBaseUrl || '').replace(/\/+$/, '');
  return {
    async sendTurn({ sessionId = '', message = null, action = null, allowLiveSkulytics = false, reasoningEffort = 'low', onEvent = () => {} }) {
      const token = await getIdToken();
      if (!token) throw new Error('Sign in with Google to use Live OCI FastAPI mode.');

      const payload = {
        session_id: sessionId || undefined,
        message: message || undefined,
        action: action || undefined,
        allow_live_skulytics: Boolean(allowLiveSkulytics),
        reasoning_effort: reasoningEffort || 'low',
        stream: true
      };

      const response = await fetchImpl(`${base}/uc7/a2ui/turn`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        try {
          const errJson = await response.json();
          detail = errJson?.detail || detail;
        } catch (_) {}
        throw new Error(detail);
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('text/event-stream') || !response.body?.getReader) {
        const json = await response.json();
        onEvent({ event: 'reply', data: json });
        for (const msg of json.a2ui_messages || []) {
          onEvent({ event: 'a2ui_message', data: msg });
        }
        onEvent({ event: 'done', data: { session_id: json.session_id } });
        return json;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let replyMeta = null;
      const messages = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        buffer = parseUc7SseBuffer(buffer, (ev) => {
          if (ev.event === 'reply') replyMeta = ev.data;
          else if (ev.event === 'a2ui_message') messages.push(ev.data);
          onEvent(ev);
        });
      }
      if (buffer.trim()) {
        parseUc7SseBuffer(`${buffer}\n\n`, (ev) => {
          if (ev.event === 'reply') replyMeta = ev.data;
          else if (ev.event === 'a2ui_message') messages.push(ev.data);
          onEvent(ev);
        });
      }
      return { ...(replyMeta || {}), a2ui_messages: messages };
    }
  };
}
