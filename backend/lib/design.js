'use strict';
/**
 * design.js — offline-first website/app design generator (zero dependencies).
 *
 * Koi paid API nahi, koi CDN nahi, koi external font/image nahi.
 * Generated preview (index.html) bina internet ke khulta hai — sirf CSS
 * gradients + inline SVG/emoji icons use hote hain.
 *
 * Exports:
 *   PRESETS        — available design presets ki list
 *   generateDesign — preset se pura design (HTML ya React+Vite) banao
 *   iterateDesign  — Hindi/Hinglish/English instruction se heuristic edits
 *                    (header bada, colour neela, dark mode default, ...)
 *
 * Iteration CSS variables par kaam karta hai (--accent, --header-pad,
 * --radius, --font-scale, ...), isliye generated CSS hamesha ye variables
 * use karta hai. Complex redesign ke liye local model (Ollama) chahiye hoga;
 * ye module sirf tez, predictable tweaks ke liye hai.
 */

const PRESETS = [
  { id: 'saas', label: 'SaaS Landing', description: 'Modern SaaS product landing — hero, features, pricing, testimonials, FAQ.' },
  { id: 'dashboard', label: 'Admin Dashboard', description: 'Sidebar wala admin dashboard — stats, chart, table, tasks.' },
  { id: 'ecommerce', label: 'E-commerce Store', description: 'Online shop — categories, product grid, offers, newsletter.' },
  { id: 'portfolio', label: 'Portfolio', description: 'Personal portfolio — skills, projects gallery, services, contact form.' },
  { id: 'school', label: 'School / Coaching', description: 'School ya coaching institute ki generic website — courses, results, admission form.' },
  { id: 'channel', label: 'YouTube Channel', description: 'Video channel page — video cards, playlists, subscriber stats.' },
  { id: 'mobile', label: 'Mobile App UI', description: 'Phone frame me mobile app screens — balance card, quick actions, bottom nav.' },
  { id: 'landing', label: 'Generic Landing', description: 'Kisi bhi business ke liye saaf-suthri landing page.' },
];

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugify(value, fallback) {
  const s = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || fallback || 'my-design';
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

/** Rang (colour) naam -> [accent, accent-2]. English + Hindi dono. */
const COLOURS = {
  blue: ['#2563eb', '#1d4ed8'], neela: ['#2563eb', '#1d4ed8'], neeli: ['#2563eb', '#1d4ed8'],
  green: ['#16a34a', '#15803d'], hara: ['#16a34a', '#15803d'], hari: ['#16a34a', '#15803d'],
  red: ['#dc2626', '#b91c1c'], laal: ['#dc2626', '#b91c1c'], lal: ['#dc2626', '#b91c1c'],
  purple: ['#7c3aed', '#6d28d9'], baingani: ['#7c3aed', '#6d28d9'], jamuni: ['#7c3aed', '#6d28d9'],
  orange: ['#ea580c', '#c2410c'], narangi: ['#ea580c', '#c2410c'],
  saffron: ['#f97316', '#ea580c'], kesariya: ['#f97316', '#ea580c'], bhagwa: ['#f97316', '#ea580c'],
  teal: ['#0d9488', '#0f766e'],
  pink: ['#db2777', '#be185d'], gulabi: ['#db2777', '#be185d'],
  black: ['#111827', '#374151'], kala: ['#111827', '#374151'], kali: ['#111827', '#374151'],
  yellow: ['#ca8a04', '#a16207'], peela: ['#ca8a04', '#a16207'], peeli: ['#ca8a04', '#a16207'],
  indigo: ['#4f46e5', '#4338ca'],
  sky: ['#0284c7', '#0369a1'], aasmani: ['#0284c7', '#0369a1'],
  maroon: ['#991b1b', '#7f1d1d'],
  brown: ['#92400e', '#78350f'], bhura: ['#92400e', '#78350f'],
};

/** Har preset ka default accent rang. */
const PRESET_ACCENT = {
  saas: COLOURS.indigo,
  dashboard: COLOURS.blue,
  ecommerce: COLOURS.orange,
  portfolio: COLOURS.purple,
  school: ['#ea580c', '#16a34a'], // kesariya + hara (generic, kisi brand ki copy nahi)
  channel: COLOURS.red,
  mobile: COLOURS.teal,
  landing: COLOURS.blue,
};

const PRESET_DEFAULT_NAME = {
  saas: 'CloudDesk',
  dashboard: 'Admin Panel',
  ecommerce: 'BazaarHub',
  portfolio: 'Aarav Sharma',
  school: 'Bright Future Academy',
  channel: 'Dewas Diaries',
  mobile: 'PaySaathi',
  landing: 'My Business',
};

/* ------------------------------------------------------------------ */
/* Preset content (English + Hindi/Devanagari)                         */
/* ------------------------------------------------------------------ */

/**
 * @returns {{layout:'page'|'dashboard'|'mobile', nav:string[],
 *            sections:object[], footer:string}}
 */
function presetContent(preset, hindi, name, description) {
  const L = (en, hi) => (hindi ? hi : en);
  const desc = description || '';

  switch (preset) {
    case 'saas':
      return {
        layout: 'page',
        nav: [L('Features', 'फ़ीचर्स'), L('Pricing', 'कीमत'), L('Reviews', 'समीक्षाएँ'), L('FAQ', 'सवाल-जवाब')],
        sections: [
          { type: 'hero', badge: L('New · Version 2.0 is live', 'नया · वर्शन 2.0 आ गया है'),
            title: L('Work smarter, not harder', 'काम आसान, नतीजा दमदार'),
            sub: desc || L(name + ' helps your team plan, track and ship work from one clean dashboard — no clutter, no learning curve.',
                           name + ' आपकी टीम को एक ही साफ़-सुथरे डैशबोर्ड से काम की योजना बनाने, ट्रैक करने और पूरा करने में मदद करता है।'),
            cta1: L('Start free trial', 'मुफ़्त ट्रायल शुरू करें'), cta2: L('Watch demo', 'डेमो देखें'),
            points: [L('No credit card needed', 'क्रेडिट कार्ड नहीं चाहिए'), L('Cancel anytime', 'कभी भी बंद करें'), L('Hindi support', 'हिंदी सपोर्ट')] },
          { type: 'stats', items: [['12,000+', L('Happy teams', 'खुश टीमें')], ['99.9%', L('Uptime', 'अपटाइम')], ['4.8/5', L('User rating', 'यूज़र रेटिंग')], ['24×7', L('Support', 'सहायता')]] },
          { type: 'features', title: L('Everything your team needs', 'आपकी टीम को जो चाहिए, सब यहाँ'),
            sub: L('Powerful tools that stay simple.', 'दमदार टूल, इस्तेमाल में आसान।'),
            items: [
              { icon: '📊', title: L('Live reports', 'लाइव रिपोर्ट'), text: L('Real-time charts for sales, tasks and growth.', 'बिक्री, काम और बढ़त के रियल-टाइम चार्ट।') },
              { icon: '🤝', title: L('Team collaboration', 'टीम सहयोग'), text: L('Comment, assign and share in one place.', 'एक ही जगह कमेंट, असाइन और शेयर करें।') },
              { icon: '🔒', title: L('Bank-grade security', 'मज़बूत सुरक्षा'), text: L('Your data stays encrypted and private.', 'आपका डेटा एन्क्रिप्टेड और निजी रहता है।') },
              { icon: '⚡', title: L('Blazing fast', 'बहुत तेज़'), text: L('Pages load in under a second, even on slow networks.', 'धीमे नेटवर्क पर भी पेज एक सेकंड में खुलता है।') },
              { icon: '📱', title: L('Works everywhere', 'हर डिवाइस पर'), text: L('Phone, tablet or laptop — same smooth experience.', 'फ़ोन, टैबलेट या लैपटॉप — हर जगह एक जैसा अनुभव।') },
              { icon: '🧩', title: L('Easy integrations', 'आसान इंटीग्रेशन'), text: L('Connect WhatsApp, Gmail, Sheets and 50+ tools.', 'WhatsApp, Gmail, Sheets और 50+ टूल जोड़ें।') },
            ] },
          { type: 'pricing', title: L('Simple, honest pricing', 'सरल और साफ़ कीमत'),
            sub: L('Start free. Upgrade when you grow.', 'मुफ़्त शुरू करें, बढ़ने पर अपग्रेड करें।'),
            plans: [
              { name: L('Starter', 'स्टार्टर'), price: '₹0', period: L('/month', '/माह'), features: [L('Up to 5 users', '5 यूज़र तक'), L('Basic reports', 'बेसिक रिपोर्ट'), L('Email support', 'ईमेल सपोर्ट')] },
              { name: L('Growth', 'ग्रोथ'), price: '₹499', period: L('/month', '/माह'), hot: true, features: [L('Unlimited users', 'असीमित यूज़र'), L('Live reports + alerts', 'लाइव रिपोर्ट + अलर्ट'), L('WhatsApp integration', 'WhatsApp इंटीग्रेशन'), L('Priority support', 'प्राथमिकता सपोर्ट')] },
              { name: L('Business', 'बिज़नेस'), price: '₹1,499', period: L('/month', '/माह'), features: [L('Everything in Growth', 'ग्रोथ की सब सुविधाएँ'), L('Custom domain', 'कस्टम डोमेन'), L('Dedicated manager', 'समर्पित मैनेजर')] },
            ] },
          { type: 'testimonials', title: L('Teams love ' + name, 'टीमें ' + name + ' को पसंद करती हैं'),
            items: [
              { name: L('Priya Verma', 'प्रिया वर्मा'), role: L('Founder, Indore', 'संस्थापक, इंदौर'), text: L('We replaced three tools with this one. Setup took ten minutes.', 'हमने तीन टूल हटाकर यही रखा। सेटअप में सिर्फ़ दस मिनट लगे।') },
              { name: L('Rahul Patil', 'राहुल पाटिल'), role: L('Sales Head, Pune', 'सेल्स हेड, पुणे'), text: L('Reports that used to take a day now update themselves.', 'जो रिपोर्ट पहले एक दिन लेती थी, अब खुद अपडेट होती है।') },
              { name: L('Sneha Khan', 'स्नेहा ख़ान'), role: L('Operations, Bhopal', 'ऑपरेशंस, भोपाल'), text: L('Hindi support made onboarding easy for our whole team.', 'हिंदी सपोर्ट से पूरी टीम को सीखना आसान हो गया।') },
            ] },
          { type: 'faq', title: L('Frequently asked questions', 'अक्सर पूछे जाने वाले सवाल'),
            items: [
              [L('Is there a free plan?', 'क्या मुफ़्त प्लान है?'), L('Yes — Starter is free forever for small teams.', 'हाँ — छोटी टीमों के लिए स्टार्टर हमेशा मुफ़्त है।')],
              [L('Can I pay via UPI?', 'क्या UPI से भुगतान कर सकते हैं?'), L('Yes, UPI, cards and net-banking are all supported.', 'हाँ, UPI, कार्ड और नेट-बैंकिंग सभी चलते हैं।')],
              [L('What if I need help?', 'मदद चाहिए तो क्या करें?'), L('Chat support in Hindi and English, 24×7.', 'हिंदी और अंग्रेज़ी में चैट सपोर्ट, 24×7।')],
            ] },
          { type: 'form', title: L('Get started today', 'आज ही शुरू करें'),
            sub: L('Tell us where to send your free account.', 'बताइए, मुफ़्त अकाउंट कहाँ भेजें।'),
            fields: [
              { label: L('Your name', 'आपका नाम'), type: 'text', ph: L('e.g. Amin Khan', 'जैसे: अमीन ख़ान') },
              { label: L('Email', 'ईमेल'), type: 'email', ph: 'you@example.com' },
            ],
            button: L('Create free account', 'मुफ़्त अकाउंट बनाएँ') },
        ],
        footer: L('Made with care in India.', 'भारत में प्यार से बनाया गया।'),
      };

    case 'dashboard':
      return {
        layout: 'dashboard',
        nav: [L('Overview', 'अवलोकन'), L('Orders', 'ऑर्डर'), L('Users', 'यूज़र'), L('Products', 'प्रोडक्ट'), L('Reports', 'रिपोर्ट'), L('Settings', 'सेटिंग्स')],
        sections: [
          { type: 'stats', items: [['₹4.82L', L('Revenue this month', 'इस माह की आय')], ['1,284', L('Total orders', 'कुल ऑर्डर')], ['8,430', L('Active users', 'सक्रिय यूज़र')], ['3.2%', L('Conversion rate', 'कन्वर्ज़न दर')]] },
          { type: 'chart', title: L('Weekly sales', 'साप्ताहिक बिक्री'),
            bars: [[L('Mon', 'सोम'), 45], [L('Tue', 'मंगल'), 62], [L('Wed', 'बुध'), 38], [L('Thu', 'गुरु'), 74], [L('Fri', 'शुक्र'), 90], [L('Sat', 'शनि'), 100], [L('Sun', 'रवि'), 68]] },
          { type: 'table', title: L('Recent orders', 'हाल के ऑर्डर'),
            head: [L('Order', 'ऑर्डर'), L('Customer', 'ग्राहक'), L('Amount', 'राशि'), L('Status', 'स्थिति')],
            rows: [
              ['#1042', L('Ramesh Gupta', 'रमेश गुप्ता'), '₹2,499', L('Delivered', 'पहुँच गया')],
              ['#1041', L('Fatima Sheikh', 'फ़ातिमा शेख़'), '₹1,199', L('Shipped', 'भेजा गया')],
              ['#1040', L('Vikram Singh', 'विक्रम सिंह'), '₹4,750', L('Processing', 'प्रोसेस में')],
              ['#1039', L('Anita Desai', 'अनीता देसाई'), '₹899', L('Delivered', 'पहुँच गया')],
              ['#1038', L('Mohd. Salim', 'मो. सलीम'), '₹3,299', L('Pending', 'बाकी है')],
            ] },
          { type: 'list', title: L('Today\'s tasks', 'आज के काम'),
            items: [
              { icon: '📦', title: L('Pack 12 pending orders', '12 बाकी ऑर्डर पैक करें'), meta: L('Warehouse', 'गोदाम'), right: L('High', 'ज़रूरी') },
              { icon: '📞', title: L('Call supplier about stock', 'स्टॉक के लिए सप्लायर को कॉल करें'), meta: L('Purchase', 'ख़रीद'), right: L('Medium', 'मध्यम') },
              { icon: '🧾', title: L('File GST return', 'GST रिटर्न भरें'), meta: L('Accounts', 'लेखा'), right: L('Due today', 'आज अंतिम दिन') },
            ] },
        ],
        footer: L('Admin panel · All data shown is sample data.', 'एडमिन पैनल · दिखाया गया डेटा नमूना है।'),
      };

    case 'ecommerce':
      return {
        layout: 'page',
        nav: [L('Shop', 'दुकान'), L('Categories', 'श्रेणियाँ'), L('Offers', 'ऑफ़र'), L('Track order', 'ऑर्डर ट्रैक करें')],
        sections: [
          { type: 'hero', badge: L('Festive sale · up to 50% off', 'त्योहार सेल · 50% तक छूट'),
            title: L('Everything you need, delivered home', 'जो चाहिए, सब घर तक'),
            sub: desc || L('Quality products at honest prices, with easy returns and cash on delivery across India.',
                           'सही दाम पर अच्छी क्वालिटी, आसान रिटर्न और पूरे भारत में कैश ऑन डिलीवरी।'),
            cta1: L('Shop now', 'अभी ख़रीदें'), cta2: L('View offers', 'ऑफ़र देखें'),
            points: [L('Free delivery over ₹499', '₹499 से ऊपर मुफ़्त डिलीवरी'), L('7-day easy returns', '7 दिन में आसान रिटर्न'), L('COD available', 'COD उपलब्ध')] },
          { type: 'cards', kind: 'category', title: L('Shop by category', 'श्रेणी के अनुसार ख़रीदें'),
            sub: L('Popular picks for every home.', 'हर घर के लिए लोकप्रिय सामान।'),
            items: [
              { icon: '👕', title: L('Fashion', 'फ़ैशन'), meta: L('2,400+ items', '2,400+ आइटम') },
              { icon: '📱', title: L('Electronics', 'इलेक्ट्रॉनिक्स'), meta: L('1,150+ items', '1,150+ आइटम') },
              { icon: '🏠', title: L('Home & kitchen', 'घर और रसोई'), meta: L('3,800+ items', '3,800+ आइटम') },
              { icon: '🧴', title: L('Beauty & care', 'ब्यूटी और केयर'), meta: L('960+ items', '960+ आइटम') },
            ] },
          { type: 'cards', kind: 'product', title: L('Bestsellers', 'सबसे ज़्यादा बिकने वाले'),
            sub: L('Loved by thousands of customers.', 'हज़ारों ग्राहकों की पसंद।'),
            items: [
              { icon: '🎧', title: L('Wireless earbuds', 'वायरलेस ईयरबड्स'), meta: '★★★★★ 4.6', price: '₹1,299', tag: '-35%' },
              { icon: '👟', title: L('Running shoes', 'रनिंग शूज़'), meta: '★★★★☆ 4.4', price: '₹1,799', tag: '-40%' },
              { icon: '⌚', title: L('Smart watch', 'स्मार्ट वॉच'), meta: '★★★★★ 4.7', price: '₹2,499', tag: '-50%' },
              { icon: '🎒', title: L('Travel backpack', 'ट्रैवल बैकपैक'), meta: '★★★★☆ 4.5', price: '₹999', tag: '-30%' },
              { icon: '🍳', title: L('Non-stick cookware set', 'नॉन-स्टिक कुकवेयर सेट'), meta: '★★★★★ 4.8', price: '₹2,199', tag: '-25%' },
              { icon: '💡', title: L('Smart LED bulb (pack of 4)', 'स्मार्ट LED बल्ब (4 का पैक)'), meta: '★★★★☆ 4.3', price: '₹649', tag: '-45%' },
            ] },
          { type: 'cta', title: L('Extra 10% off on first order', 'पहले ऑर्डर पर अतिरिक्त 10% छूट'),
            sub: L('Use code PEHLA10 at checkout.', 'चेकआउट पर कोड PEHLA10 लगाएँ।'),
            button: L('Claim offer', 'ऑफ़र लें') },
          { type: 'testimonials', title: L('Happy customers', 'खुश ग्राहक'),
            items: [
              { name: L('Sunita Devi', 'सुनीता देवी'), role: L('Dewas', 'देवास'), text: L('Delivered in two days. Quality is better than expected.', 'दो दिन में डिलीवरी हो गई। क्वालिटी उम्मीद से अच्छी है।') },
              { name: L('Arjun Mehta', 'अर्जुन मेहता'), role: L('Indore', 'इंदौर'), text: L('Return was painless, refund came in 3 days.', 'रिटर्न बहुत आसान था, रिफ़ंड 3 दिन में आ गया।') },
              { name: L('Kavita Rao', 'कविता राव'), role: L('Ujjain', 'उज्जैन'), text: L('Prices are lower than my local market. Highly recommended.', 'दाम स्थानीय बाज़ार से कम हैं। ज़रूर आज़माएँ।') },
            ] },
          { type: 'form', title: L('Get offers on WhatsApp & email', 'WhatsApp और ईमेल पर ऑफ़र पाएँ'),
            sub: L('One message a week. No spam.', 'हफ़्ते में एक मैसेज। कोई स्पैम नहीं।'),
            fields: [{ label: L('Email or mobile', 'ईमेल या मोबाइल'), type: 'text', ph: L('you@example.com / 98XXXXXXXX', 'you@example.com / 98XXXXXXXX') }],
            button: L('Subscribe', 'सब्सक्राइब करें') },
        ],
        footer: L('Secure payments · Easy returns · Made in India.', 'सुरक्षित भुगतान · आसान रिटर्न · भारत में निर्मित।'),
      };

    case 'portfolio':
      return {
        layout: 'page',
        nav: [L('About', 'मेरे बारे में'), L('Skills', 'कौशल'), L('Projects', 'प्रोजेक्ट'), L('Contact', 'संपर्क')],
        sections: [
          { type: 'hero', badge: L('Available for freelance work', 'फ़्रीलांस काम के लिए उपलब्ध'),
            title: L('Hi, I am ' + name, 'नमस्ते, मैं ' + name + ' हूँ'),
            sub: desc || L('Full-stack developer with 15 years of experience in React, Node.js, PHP and Python. I build fast, reliable web apps for businesses of every size.',
                           'React, Node.js, PHP और Python में 15 साल के अनुभव वाला फुल-स्टैक डेवलपर। हर आकार के व्यवसाय के लिए तेज़ और भरोसेमंद वेब ऐप बनाता हूँ।'),
            cta1: L('View my work', 'मेरा काम देखें'), cta2: L('Hire me', 'काम के लिए संपर्क करें'),
            points: [L('15+ years experience', '15+ साल का अनुभव'), L('120+ projects shipped', '120+ प्रोजेक्ट पूरे'), L('Remote friendly', 'रिमोट काम उपलब्ध')] },
          { type: 'skills', title: L('My skills', 'मेरे कौशल'),
            items: [['React / JavaScript', 92], ['Node.js', 88], ['PHP / Laravel', 90], ['Python', 80], ['MySQL', 85], [L('UI design', 'UI डिज़ाइन'), 75]] },
          { type: 'cards', kind: 'project', title: L('Selected projects', 'चुने हुए प्रोजेक्ट'),
            sub: L('Recent work I am proud of.', 'हाल का काम, जिस पर मुझे गर्व है।'),
            items: [
              { icon: '🛒', title: L('E-commerce platform', 'ई-कॉमर्स प्लेटफ़ॉर्म'), meta: 'React · Node.js · MySQL' },
              { icon: '🏫', title: L('School management system', 'स्कूल मैनेजमेंट सिस्टम'), meta: 'Laravel · MySQL' },
              { icon: '📈', title: L('Stock dashboard', 'स्टॉक डैशबोर्ड'), meta: 'Python · React' },
              { icon: '🎬', title: L('Video automation suite', 'वीडियो ऑटोमेशन सूट'), meta: 'Node.js · FFmpeg' },
              { icon: '🏥', title: L('Clinic appointment app', 'क्लिनिक अपॉइंटमेंट ऐप'), meta: 'React · PHP' },
              { icon: '🧾', title: L('Billing & GST software', 'बिलिंग और GST सॉफ़्टवेयर'), meta: 'PHP · MySQL' },
            ] },
          { type: 'features', title: L('Services', 'सेवाएँ'),
            sub: L('What I can build for you.', 'मैं आपके लिए क्या बना सकता हूँ।'),
            items: [
              { icon: '🌐', title: L('Websites', 'वेबसाइट'), text: L('Fast, mobile-first business websites.', 'तेज़, मोबाइल-फ़र्स्ट बिज़नेस वेबसाइट।') },
              { icon: '🖥️', title: L('Web applications', 'वेब ऐप्लिकेशन'), text: L('Dashboards, portals and custom tools.', 'डैशबोर्ड, पोर्टल और कस्टम टूल।') },
              { icon: '🔧', title: L('Maintenance', 'रखरखाव'), text: L('Updates, speed fixes and security.', 'अपडेट, स्पीड सुधार और सुरक्षा।') },
            ] },
          { type: 'testimonials', title: L('Kind words', 'ग्राहकों की राय'),
            items: [
              { name: L('Nikhil Jain', 'निखिल जैन'), role: L('Shop owner', 'दुकान मालिक'), text: L('Our online orders doubled after the new website.', 'नई वेबसाइट के बाद हमारे ऑनलाइन ऑर्डर दोगुने हो गए।') },
              { name: L('Farah Ali', 'फ़राह अली'), role: L('Institute director', 'संस्थान निदेशक'), text: L('Delivered on time, explained everything in simple Hindi.', 'समय पर काम दिया, सब कुछ आसान हिंदी में समझाया।') },
              { name: L('Deepak Yadav', 'दीपक यादव'), role: L('Startup founder', 'स्टार्टअप संस्थापक'), text: L('Rare mix of speed and clean code. Will hire again.', 'रफ़्तार और साफ़ कोड का दुर्लभ मेल। फिर काम दूँगा।') },
            ] },
          { type: 'form', title: L('Let\'s build something', 'कुछ नया बनाते हैं'),
            sub: L('Tell me about your project. Reply within 24 hours.', 'अपने प्रोजेक्ट के बारे में बताइए। 24 घंटे में जवाब मिलेगा।'),
            fields: [
              { label: L('Your name', 'आपका नाम'), type: 'text', ph: L('Full name', 'पूरा नाम') },
              { label: L('Email', 'ईमेल'), type: 'email', ph: 'you@example.com' },
              { label: L('Project details', 'प्रोजेक्ट की जानकारी'), type: 'textarea', ph: L('What do you want to build?', 'आप क्या बनवाना चाहते हैं?') },
            ],
            button: L('Send message', 'मैसेज भेजें') },
        ],
        footer: L('Built with HTML, CSS and JavaScript — no trackers.', 'HTML, CSS और JavaScript से बना — कोई ट्रैकर नहीं।'),
      };

    case 'school':
      return {
        layout: 'page',
        nav: [L('Courses', 'कोर्स'), L('Results', 'परिणाम'), L('Why us', 'हम क्यों'), L('Admission', 'प्रवेश')],
        sections: [
          { type: 'hero', badge: L('Admissions open · Session 2026–27', 'प्रवेश शुरू · सत्र 2026–27'),
            title: L('Strong foundation, bright future', 'मज़बूत नींव, उज्ज्वल भविष्य'),
            sub: desc || L(name + ' offers caring, result-focused coaching for Classes 6–12, JEE, NEET and board exams — small batches, personal attention, regular tests.',
                           name + ' कक्षा 6–12, JEE, NEET और बोर्ड परीक्षा के लिए परिणाम-केंद्रित कोचिंग देता है — छोटे बैच, व्यक्तिगत ध्यान और नियमित टेस्ट।'),
            cta1: L('Apply for admission', 'प्रवेश के लिए आवेदन करें'), cta2: L('Book free demo class', 'मुफ़्त डेमो क्लास बुक करें'),
            points: [L('Small batches (max 30)', 'छोटे बैच (अधिकतम 30)'), L('Weekly tests', 'साप्ताहिक टेस्ट'), L('Affordable fees', 'किफ़ायती फ़ीस')] },
          { type: 'stats', items: [['2,500+', L('Students taught', 'पढ़ाए गए छात्र')], ['94%', L('Board pass rate', 'बोर्ड पास दर')], ['180+', L('Selections last year', 'पिछले साल चयन')], ['12', L('Expert teachers', 'विशेषज्ञ शिक्षक')]] },
          { type: 'cards', kind: 'course', title: L('Our courses', 'हमारे कोर्स'),
            sub: L('For every class and every goal.', 'हर कक्षा और हर लक्ष्य के लिए।'),
            items: [
              { icon: '📐', title: L('Class 9–10 Foundation', 'कक्षा 9–10 फ़ाउंडेशन'), meta: L('Maths · Science · English', 'गणित · विज्ञान · अंग्रेज़ी'), price: L('₹800/month', '₹800/माह') },
              { icon: '🧪', title: L('Class 11–12 Science', 'कक्षा 11–12 विज्ञान'), meta: L('Physics · Chemistry · Maths/Bio', 'भौतिकी · रसायन · गणित/जीवविज्ञान'), price: L('₹1,200/month', '₹1,200/माह') },
              { icon: '🎯', title: L('JEE (Main + Advanced)', 'JEE (Main + Advanced)'), meta: L('2-year programme', '2 साल का कार्यक्रम'), price: L('₹2,500/month', '₹2,500/माह') },
              { icon: '🩺', title: L('NEET-UG', 'NEET-UG'), meta: L('Biology-focused batches', 'जीवविज्ञान-केंद्रित बैच'), price: L('₹2,500/month', '₹2,500/माह') },
              { icon: '🏛️', title: L('MPPSC / SSC / Banking', 'MPPSC / SSC / बैंकिंग'), meta: L('Govt exam preparation', 'सरकारी परीक्षा तैयारी'), price: L('₹1,000/month', '₹1,000/माह') },
              { icon: '💻', title: L('Computer & Spoken English', 'कंप्यूटर और स्पोकन इंग्लिश'), meta: L('Job-ready skills', 'नौकरी के लिए तैयार कौशल'), price: L('₹600/month', '₹600/माह') },
            ] },
          { type: 'features', title: L('Why parents trust us', 'अभिभावक हम पर भरोसा क्यों करते हैं'),
            sub: L('Discipline, care and results — together.', 'अनुशासन, देखभाल और परिणाम — साथ-साथ।'),
            items: [
              { icon: '👨‍🏫', title: L('Experienced teachers', 'अनुभवी शिक्षक'), text: L('Subject experts who explain in simple Hindi and English.', 'विषय विशेषज्ञ, जो आसान हिंदी और अंग्रेज़ी में समझाते हैं।') },
              { icon: '📝', title: L('Weekly tests & reports', 'साप्ताहिक टेस्ट और रिपोर्ट'), text: L('Parents get progress updates every week.', 'अभिभावकों को हर हफ़्ते प्रगति की जानकारी मिलती है।') },
              { icon: '📚', title: L('Free study material', 'मुफ़्त अध्ययन सामग्री'), text: L('Notes, practice sets and previous-year papers included.', 'नोट्स, प्रैक्टिस सेट और पिछले साल के पेपर शामिल।') },
              { icon: '🛡️', title: L('Safe campus', 'सुरक्षित परिसर'), text: L('CCTV, separate batches and caring staff.', 'CCTV, अलग बैच और देखभाल करने वाला स्टाफ़।') },
            ] },
          { type: 'table', title: L('Recent toppers', 'हाल के टॉपर'),
            head: [L('Student', 'छात्र'), L('Exam', 'परीक्षा'), L('Score', 'अंक')],
            rows: [
              [L('Anjali Sharma', 'अंजलि शर्मा'), L('Class 10 Board', 'कक्षा 10 बोर्ड'), '97.2%'],
              [L('Mohd. Arman', 'मो. अरमान'), L('Class 12 Board', 'कक्षा 12 बोर्ड'), '95.6%'],
              [L('Ritu Patidar', 'रितु पाटीदार'), 'NEET-UG', '642/720'],
              [L('Sahil Verma', 'साहिल वर्मा'), 'JEE Main', '99.1 %ile'],
            ] },
          { type: 'form', title: L('Admission enquiry', 'प्रवेश पूछताछ'),
            sub: L('Fill this form — we will call you back today.', 'यह फ़ॉर्म भरिए — हम आज ही आपको कॉल करेंगे।'),
            fields: [
              { label: L('Student name', 'छात्र का नाम'), type: 'text', ph: L('Full name', 'पूरा नाम') },
              { label: L('Class / course', 'कक्षा / कोर्स'), type: 'text', ph: L('e.g. Class 10 / NEET', 'जैसे: कक्षा 10 / NEET') },
              { label: L('Mobile number', 'मोबाइल नंबर'), type: 'tel', ph: '98XXXXXXXX' },
            ],
            button: L('Request a callback', 'कॉलबैक का अनुरोध करें') },
          { type: 'faq', title: L('Common questions', 'आम सवाल'),
            items: [
              [L('Is there a free demo class?', 'क्या मुफ़्त डेमो क्लास है?'), L('Yes, 3 free demo classes for every course.', 'हाँ, हर कोर्स के लिए 3 मुफ़्त डेमो क्लास।')],
              [L('Can fees be paid monthly?', 'क्या फ़ीस मासिक दे सकते हैं?'), L('Yes, monthly instalments with no extra charge.', 'हाँ, बिना अतिरिक्त शुल्क के मासिक किस्तें।')],
              [L('What are the batch timings?', 'बैच का समय क्या है?'), L('Morning 7–9 and evening 4–8, Monday to Saturday.', 'सुबह 7–9 और शाम 4–8, सोमवार से शनिवार।')],
            ] },
        ],
        footer: L('Visit us for a free campus tour and demo class.', 'मुफ़्त कैंपस भ्रमण और डेमो क्लास के लिए आइए।'),
      };

    case 'channel':
      return {
        layout: 'page',
        nav: [L('Videos', 'वीडियो'), L('Playlists', 'प्लेलिस्ट'), L('About', 'चैनल के बारे में'), L('Subscribe', 'सब्सक्राइब')],
        sections: [
          { type: 'hero', badge: L('New video every day at 7 PM', 'रोज़ शाम 7 बजे नया वीडियो'),
            title: L(name + ' — stories from our city', name + ' — हमारे शहर की कहानियाँ'),
            sub: desc || L('Hindi videos on local places, history, food and everyday life. Simple language, real locations, new episode daily.',
                           'स्थानीय जगहों, इतिहास, खाने और रोज़मर्रा की ज़िंदगी पर हिंदी वीडियो। आसान भाषा, असली जगहें, रोज़ नया एपिसोड।'),
            cta1: L('▶ Watch latest video', '▶ ताज़ा वीडियो देखें'), cta2: L('Subscribe free', 'मुफ़्त सब्सक्राइब करें'),
            points: [L('Daily uploads', 'रोज़ अपलोड'), L('Hindi narration', 'हिंदी आवाज़'), L('Family friendly', 'परिवार के लिए उपयुक्त')] },
          { type: 'stats', items: [['1.2L+', L('Subscribers', 'सब्सक्राइबर')], ['480+', L('Videos', 'वीडियो')], ['2.5 Cr', L('Total views', 'कुल व्यूज़')], ['7 PM', L('Daily upload', 'रोज़ का अपलोड')]] },
          { type: 'cards', kind: 'video', title: L('Latest videos', 'ताज़ा वीडियो'),
            sub: L('Fresh from the channel.', 'चैनल से बिल्कुल नए।'),
            items: [
              { icon: '🏯', title: L('The 300-year-old fort nobody talks about', '300 साल पुराना किला, जिसकी चर्चा कोई नहीं करता'), meta: L('1.2L views · 2 days ago', '1.2 लाख व्यूज़ · 2 दिन पहले'), tag: '12:40' },
              { icon: '🍲', title: L('Best street food under ₹100', '₹100 से कम में सबसे अच्छा स्ट्रीट फ़ूड'), meta: L('86K views · 4 days ago', '86 हज़ार व्यूज़ · 4 दिन पहले'), tag: '09:15' },
              { icon: '🌅', title: L('Sunrise at the hill temple', 'पहाड़ी मंदिर पर सूर्योदय'), meta: L('2.1L views · 1 week ago', '2.1 लाख व्यूज़ · 1 हफ़्ते पहले'), tag: '07:02' },
              { icon: '🚉', title: L('Railway station: then and now', 'रेलवे स्टेशन: तब और अब'), meta: L('54K views · 1 week ago', '54 हज़ार व्यूज़ · 1 हफ़्ते पहले'), tag: '11:28' },
              { icon: '🏫', title: L('Inside the oldest school of the district', 'ज़िले के सबसे पुराने स्कूल के अंदर'), meta: L('39K views · 2 weeks ago', '39 हज़ार व्यूज़ · 2 हफ़्ते पहले'), tag: '14:05' },
              { icon: '🌊', title: L('Monsoon at the waterfall', 'झरने पर मानसून'), meta: L('3.4L views · 2 weeks ago', '3.4 लाख व्यूज़ · 2 हफ़्ते पहले'), tag: '08:47' },
            ] },
          { type: 'cards', kind: 'category', title: L('Playlists', 'प्लेलिस्ट'),
            sub: L('Watch series in order.', 'सीरीज़ क्रम से देखें।'),
            items: [
              { icon: '🏙️', title: L('Top 100 places', 'टॉप 100 जगहें'), meta: L('62 videos', '62 वीडियो') },
              { icon: '📖', title: L('Moral stories', 'नैतिक कहानियाँ'), meta: L('45 videos', '45 वीडियो') },
              { icon: '🎬', title: L('Movie explanations', 'फ़िल्म की व्याख्या'), meta: L('28 videos', '28 वीडियो') },
              { icon: '🛕', title: L('Temples & heritage', 'मंदिर और धरोहर'), meta: L('37 videos', '37 वीडियो') },
            ] },
          { type: 'form', title: L('Never miss a video', 'कोई वीडियो न छूटे'),
            sub: L('Get a WhatsApp/email reminder for new uploads.', 'नए अपलोड की WhatsApp/ईमेल सूचना पाएँ।'),
            fields: [{ label: L('Email or mobile', 'ईमेल या मोबाइल'), type: 'text', ph: L('you@example.com / 98XXXXXXXX', 'you@example.com / 98XXXXXXXX') }],
            button: L('Notify me', 'मुझे सूचित करें') },
        ],
        footer: L('Thanks for watching. Like, share and subscribe!', 'देखने के लिए धन्यवाद। लाइक, शेयर और सब्सक्राइब करें!'),
      };

    case 'mobile':
      return {
        layout: 'mobile',
        nav: [L('Home', 'होम'), L('Payments', 'भुगतान'), L('Cards', 'कार्ड'), L('Profile', 'प्रोफ़ाइल')],
        sections: [
          { type: 'hero', badge: L('UPI · Cards · Bills', 'UPI · कार्ड · बिल'),
            title: L('Payments, simple as a message', 'भुगतान, मैसेज जितना आसान'),
            sub: desc || L(name + ' lets you pay anyone, recharge and settle bills in seconds — in Hindi or English, even on slow networks.',
                           name + ' से किसी को भी भुगतान करें, रिचार्ज करें और बिल भरें — हिंदी या अंग्रेज़ी में, धीमे नेटवर्क पर भी।'),
            cta1: L('Download the app', 'ऐप डाउनलोड करें'), cta2: L('See features', 'फ़ीचर्स देखें'),
            points: [L('Zero fees on UPI', 'UPI पर शून्य शुल्क'), L('Hindi interface', 'हिंदी इंटरफ़ेस')] },
          { type: 'features', title: L('Why people switch', 'लोग क्यों बदलते हैं'),
            sub: L('Built for Bharat, not just metros.', 'सिर्फ़ महानगरों के लिए नहीं, पूरे भारत के लिए।'),
            items: [
              { icon: '⚡', title: L('2-second payments', '2 सेकंड में भुगतान'), text: L('Scan, confirm, done.', 'स्कैन करें, कन्फ़र्म करें, हो गया।') },
              { icon: '🔐', title: L('PIN + fingerprint', 'PIN + फ़िंगरप्रिंट'), text: L('Every payment needs your approval.', 'हर भुगतान को आपकी मंज़ूरी चाहिए।') },
              { icon: '🧾', title: L('Smart bill reminders', 'स्मार्ट बिल रिमाइंडर'), text: L('Never pay a late fee again.', 'फिर कभी लेट फ़ीस न भरें।') },
            ] },
          { type: 'stats', items: [['50L+', L('Downloads', 'डाउनलोड')], ['4.6★', L('Play Store rating', 'Play Store रेटिंग')], ['28', L('Languages', 'भाषाएँ')], ['₹0', L('UPI fees', 'UPI शुल्क')]] },
        ],
        footer: L('Available on Android and iOS.', 'Android और iOS पर उपलब्ध।'),
      };

    case 'landing':
    default:
      return {
        layout: 'page',
        nav: [L('Services', 'सेवाएँ'), L('Gallery', 'गैलरी'), L('Pricing', 'कीमत'), L('Contact', 'संपर्क')],
        sections: [
          { type: 'hero', badge: L('Trusted by 500+ customers', '500+ ग्राहकों का भरोसा'),
            title: L('Quality you can see, service you can trust', 'गुणवत्ता जो दिखे, सेवा जिस पर भरोसा हो'),
            sub: desc || L(name + ' brings honest pricing, skilled people and on-time delivery to your neighbourhood.',
                           name + ' आपके इलाके में सही दाम, कुशल लोग और समय पर सेवा लाता है।'),
            cta1: L('Get a free quote', 'मुफ़्त कोटेशन पाएँ'), cta2: L('Call us', 'हमें कॉल करें'),
            points: [L('Same-day service', 'उसी दिन सेवा'), L('Transparent pricing', 'पारदर्शी दाम'), L('Satisfaction guarantee', 'संतुष्टि की गारंटी')] },
          { type: 'features', title: L('What we do', 'हम क्या करते हैं'),
            sub: L('Complete solutions under one roof.', 'एक ही छत के नीचे पूरे समाधान।'),
            items: [
              { icon: '🛠️', title: L('Expert service', 'विशेषज्ञ सेवा'), text: L('Trained, verified professionals at your door.', 'प्रशिक्षित, सत्यापित पेशेवर आपके दरवाज़े पर।') },
              { icon: '💰', title: L('Fair pricing', 'उचित दाम'), text: L('Quote before work starts. No surprises.', 'काम शुरू होने से पहले कोटेशन। कोई छिपा ख़र्च नहीं।') },
              { icon: '⏰', title: L('On time, every time', 'हमेशा समय पर'), text: L('We respect your schedule like our own.', 'आपके समय का सम्मान, अपने समय जैसा।') },
              { icon: '⭐', title: L('Rated 4.9/5', 'रेटिंग 4.9/5'), text: L('Hundreds of happy repeat customers.', 'सैकड़ों खुश, बार-बार आने वाले ग्राहक।') },
            ] },
          { type: 'stats', items: [['10+', L('Years in business', 'साल का अनुभव')], ['5,000+', L('Jobs completed', 'पूरे किए काम')], ['4.9/5', L('Average rating', 'औसत रेटिंग')], ['98%', L('Repeat customers', 'वापस आने वाले ग्राहक')]] },
          { type: 'gallery', title: L('Our recent work', 'हमारा हाल का काम'),
            items: [
              { title: L('Home renovation', 'घर का नवीनीकरण'), meta: L('Completed in 12 days', '12 दिन में पूरा') },
              { title: L('Shop setup', 'दुकान सेटअप'), meta: L('Turnkey project', 'पूरी ज़िम्मेदारी वाला प्रोजेक्ट') },
              { title: L('Office interiors', 'ऑफ़िस इंटीरियर'), meta: L('2,000 sq ft', '2,000 वर्ग फ़ुट') },
              { title: L('Custom furniture', 'कस्टम फ़र्नीचर'), meta: L('Made to order', 'ऑर्डर पर बनाया') },
            ] },
          { type: 'pricing', title: L('Popular packages', 'लोकप्रिय पैकेज'),
            sub: L('Pick what fits your budget.', 'अपने बजट के अनुसार चुनें।'),
            plans: [
              { name: L('Basic', 'बेसिक'), price: '₹999', period: L(' onwards', ' से शुरू'), features: [L('Single service visit', 'एक सेवा विज़िट'), L('7-day warranty', '7 दिन की वारंटी')] },
              { name: L('Standard', 'स्टैंडर्ड'), price: '₹2,499', period: L(' onwards', ' से शुरू'), hot: true, features: [L('Complete job', 'पूरा काम'), L('30-day warranty', '30 दिन की वारंटी'), L('Free follow-up visit', 'मुफ़्त फ़ॉलो-अप विज़िट')] },
              { name: L('Premium', 'प्रीमियम'), price: '₹4,999', period: L(' onwards', ' से शुरू'), features: [L('Priority booking', 'प्राथमिकता बुकिंग'), L('90-day warranty', '90 दिन की वारंटी'), L('Dedicated support', 'समर्पित सपोर्ट')] },
            ] },
          { type: 'testimonials', title: L('What customers say', 'ग्राहक क्या कहते हैं'),
            items: [
              { name: L('Manoj Tiwari', 'मनोज तिवारी'), role: L('Homeowner', 'गृहस्वामी'), text: L('Clean work, fair price, finished a day early.', 'साफ़ काम, सही दाम, एक दिन पहले पूरा।') },
              { name: L('Rekha Jain', 'रेखा जैन'), role: L('Boutique owner', 'बुटीक मालिक'), text: L('They understood exactly what I wanted.', 'उन्होंने ठीक वही समझा जो मैं चाहती थी।') },
              { name: L('Imran Sheikh', 'इमरान शेख़'), role: L('Cafe owner', 'कैफ़े मालिक'), text: L('My go-to team for every job now.', 'अब हर काम के लिए यही टीम है।') },
            ] },
          { type: 'form', title: L('Request a callback', 'कॉलबैक का अनुरोध करें'),
            sub: L('We usually respond within 30 minutes.', 'हम आमतौर पर 30 मिनट में जवाब देते हैं।'),
            fields: [
              { label: L('Your name', 'आपका नाम'), type: 'text', ph: L('Full name', 'पूरा नाम') },
              { label: L('Mobile number', 'मोबाइल नंबर'), type: 'tel', ph: '98XXXXXXXX' },
              { label: L('What do you need?', 'आपको क्या चाहिए?'), type: 'textarea', ph: L('Describe the work briefly', 'काम का संक्षिप्त विवरण दें') },
            ],
            button: L('Request callback', 'कॉलबैक माँगें') },
        ],
        footer: L('Open all 7 days · 9 AM – 9 PM.', 'सातों दिन खुला · सुबह 9 – रात 9।'),
      };
  }
}

/* ------------------------------------------------------------------ */
/* CSS — saare iterate-able values CSS variables me hain               */
/* ------------------------------------------------------------------ */

function buildCss(accent, accent2) {
  return `/* Design variables — iterateDesign inhi ko badalta hai.
   Khud bhi badal sakte ho: --accent (rang), --header-pad, --radius, ... */
:root{
  --accent:${accent};
  --accent-2:${accent2};
  --accent-soft:color-mix(in srgb,var(--accent) 12%,transparent);
  --bg:#f7f8fc;
  --surface:#ffffff;
  --surface-2:#eef1f8;
  --text:#141a2a;
  --muted:#5b6478;
  --border:#e2e6f0;
  --header-pad:16px;
  --header-font:20px;
  --radius:16px;
  --font-scale:1;
  --space-scale:1;
  --btn-scale:1;
  --hero-pad:88px;
  --hero-font:52px;
  --sidebar-w:260px;
  --shadow-blur:24px;
  --shadow-color:rgba(20,26,42,.12);
}
[data-theme="dark"]{
  --bg:#0d1120;
  --surface:#161c30;
  --surface-2:#1e2742;
  --text:#eef1fa;
  --muted:#9aa5c0;
  --border:#283252;
  --shadow-color:rgba(0,0,0,.45);
}
*{box-sizing:border-box;margin:0;padding:0}
html{font-size:calc(16px * var(--font-scale));scroll-behavior:smooth}
body{
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Devanagari","Mangal",sans-serif;
  background:var(--bg);color:var(--text);line-height:1.6;
  transition:background .25s ease,color .25s ease;
}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px;border-radius:6px}
.wrap{max-width:1140px;margin:0 auto;padding:0 20px}
.skip{position:absolute;left:-9999px;top:0;background:var(--accent);color:#fff;padding:8px 16px;z-index:99}
.skip:focus{left:8px;top:8px}

/* Header / nav */
.site-header{
  position:sticky;top:0;z-index:50;
  background:color-mix(in srgb,var(--surface) 88%,transparent);
  backdrop-filter:blur(10px);border-bottom:1px solid var(--border);
}
.header-in{display:flex;align-items:center;gap:20px;padding:var(--header-pad) 0}
.brand{display:flex;align-items:center;gap:10px;font-size:var(--header-font);font-weight:800;color:var(--text)}
.brand:hover{text-decoration:none}
.brand-mark{
  width:calc(var(--header-font) * 1.7);height:calc(var(--header-font) * 1.7);
  border-radius:calc(var(--radius) * .55);flex:none;
  background:linear-gradient(135deg,var(--accent),var(--accent-2));
  color:#fff;display:grid;place-items:center;font-size:.95em;
}
.main-nav{display:flex;gap:22px;margin-left:auto}
.main-nav a{color:var(--muted);font-weight:600}
.main-nav a:hover{color:var(--accent);text-decoration:none}
.header-actions{display:flex;align-items:center;gap:10px;margin-left:auto}
.main-nav + .header-actions{margin-left:0}
.icon-btn{
  width:42px;height:42px;border-radius:50%;border:1px solid var(--border);
  background:var(--surface);color:var(--text);font-size:18px;cursor:pointer;
  display:grid;place-items:center;
}
.icon-btn:hover{border-color:var(--accent)}
.nav-toggle{display:none}

/* Buttons */
.btn{
  display:inline-block;border:0;cursor:pointer;font-weight:700;text-align:center;
  padding:calc(12px * var(--btn-scale)) calc(26px * var(--btn-scale));
  font-size:calc(1rem * var(--btn-scale));border-radius:calc(var(--radius) * .8);
  transition:transform .15s ease,box-shadow .15s ease;
}
.btn:hover{transform:translateY(-2px);text-decoration:none}
.btn-primary{background:linear-gradient(135deg,var(--accent),var(--accent-2));color:#fff;box-shadow:0 8px var(--shadow-blur) var(--shadow-color)}
.btn-ghost{background:var(--surface);color:var(--text);border:1px solid var(--border)}

/* Hero */
.hero{
  padding:var(--hero-pad) 0 calc(var(--hero-pad) * .8);text-align:center;position:relative;overflow:hidden;
  background:
    radial-gradient(600px 300px at 15% 0%,var(--accent-soft),transparent 60%),
    radial-gradient(600px 300px at 85% 10%,var(--accent-soft),transparent 60%);
}
.badge{
  display:inline-block;background:var(--accent-soft);color:var(--accent);
  font-weight:700;font-size:.85rem;padding:6px 14px;border-radius:999px;margin-bottom:18px;
}
.hero h1{font-size:clamp(2rem,6vw,var(--hero-font));line-height:1.15;letter-spacing:-.02em;max-width:820px;margin:0 auto 16px}
.hero .sub{color:var(--muted);font-size:1.15rem;max-width:680px;margin:0 auto 28px}
.hero-ctas{display:flex;gap:14px;justify-content:center;flex-wrap:wrap}
.hero-points{display:flex;gap:22px;justify-content:center;flex-wrap:wrap;margin-top:26px;color:var(--muted);font-weight:600;font-size:.95rem}
.hero-points span::before{content:"✓ ";color:var(--accent);font-weight:800}

/* Sections */
.section{padding:calc(72px * var(--space-scale)) 0}
.section.alt{background:var(--surface)}
.section-head{text-align:center;max-width:680px;margin:0 auto calc(40px * var(--space-scale))}
.section-head h2{font-size:clamp(1.6rem,4vw,2.2rem);letter-spacing:-.01em;margin-bottom:8px}
.section-head p{color:var(--muted)}
.grid{display:grid;gap:calc(20px * var(--space-scale))}
.grid-3{grid-template-columns:repeat(3,1fr)}
.grid-4{grid-template-columns:repeat(4,1fr)}
.grid-2{grid-template-columns:repeat(2,1fr)}

/* Cards */
.card{
  background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);
  padding:calc(24px * var(--space-scale));box-shadow:0 6px var(--shadow-blur) var(--shadow-color);
}
.section.alt .card{background:var(--bg)}
.card .icon{font-size:2rem;margin-bottom:12px}
.card h3{margin-bottom:6px;font-size:1.1rem}
.card p{color:var(--muted)}
.thumb{
  height:150px;border-radius:calc(var(--radius) * .75);margin-bottom:16px;position:relative;
  display:grid;place-items:center;font-size:3.2rem;color:#fff;overflow:hidden;
  background:linear-gradient(135deg,var(--accent),var(--accent-2));
}
.thumb::after{content:"";position:absolute;inset:0;background:radial-gradient(220px 120px at 80% 0%,rgba(255,255,255,.35),transparent 60%)}
.thumb .tag{
  position:absolute;top:10px;left:10px;z-index:1;background:rgba(0,0,0,.55);color:#fff;
  font-size:.78rem;font-weight:700;padding:3px 10px;border-radius:999px;
}
.thumb .duration{position:absolute;bottom:10px;right:10px;z-index:1;background:rgba(0,0,0,.65);color:#fff;font-size:.78rem;font-weight:700;padding:2px 8px;border-radius:6px}
.card .meta{color:var(--muted);font-size:.92rem}
.card .price{font-size:1.25rem;font-weight:800;color:var(--accent);margin-top:8px}
.card .buy{margin-top:14px;width:100%}

/* Stats */
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:calc(20px * var(--space-scale))}
.stat{
  text-align:center;background:var(--surface);border:1px solid var(--border);
  border-radius:var(--radius);padding:calc(26px * var(--space-scale)) 12px;
  box-shadow:0 6px var(--shadow-blur) var(--shadow-color);
}
.stat .num{font-size:2rem;font-weight:800;color:var(--accent);letter-spacing:-.02em}
.stat .lbl{color:var(--muted);font-weight:600;font-size:.95rem}

/* Pricing */
.plan{position:relative;display:flex;flex-direction:column}
.plan.hot{border:2px solid var(--accent);transform:translateY(-6px)}
.plan .plan-name{font-weight:800;text-transform:uppercase;letter-spacing:.06em;font-size:.85rem;color:var(--muted)}
.plan .plan-price{font-size:2.4rem;font-weight:800;margin:8px 0 2px}
.plan .plan-price small{font-size:1rem;color:var(--muted);font-weight:600}
.plan ul{list-style:none;margin:18px 0 24px;display:grid;gap:10px;color:var(--muted)}
.plan ul li::before{content:"✓ ";color:var(--accent);font-weight:800}
.plan .btn{margin-top:auto}
.hot-tag{
  position:absolute;top:-14px;right:18px;background:linear-gradient(135deg,var(--accent),var(--accent-2));
  color:#fff;font-size:.78rem;font-weight:800;padding:4px 12px;border-radius:999px;
}

/* Table */
.table-card{overflow-x:auto;padding:8px}
table{width:100%;border-collapse:collapse;min-width:520px}
th,td{text-align:left;padding:14px 16px;border-bottom:1px solid var(--border)}
th{color:var(--muted);font-size:.85rem;text-transform:uppercase;letter-spacing:.05em}
tbody tr:hover{background:var(--accent-soft)}
.pill{background:var(--accent-soft);color:var(--accent);font-weight:700;font-size:.82rem;padding:3px 12px;border-radius:999px;white-space:nowrap}

/* Chart (dashboard) */
.chart{display:flex;align-items:flex-end;gap:14px;height:190px;padding:10px 6px 0}
.bar-col{flex:1;display:flex;flex-direction:column;align-items:center;gap:8px;height:100%;justify-content:flex-end}
.bar{
  width:100%;max-width:52px;border-radius:calc(var(--radius) * .5) calc(var(--radius) * .5) 0 0;
  background:linear-gradient(180deg,var(--accent),var(--accent-2));min-height:8px;
}
.bar-col span{color:var(--muted);font-size:.85rem;font-weight:600}

/* List rows */
.rows{display:grid;gap:12px}
.row{
  display:flex;align-items:center;gap:16px;background:var(--surface);
  border:1px solid var(--border);border-radius:var(--radius);padding:16px 20px;
}
.row .icon{font-size:1.5rem}
.row .grow{flex:1;min-width:0}
.row .meta{color:var(--muted);font-size:.9rem}

/* Skills */
.skill{margin-bottom:20px}
.skill-head{display:flex;justify-content:space-between;font-weight:700;margin-bottom:8px}
.skill-track{height:12px;background:var(--surface-2);border-radius:999px;overflow:hidden}
.skill-fill{height:100%;border-radius:999px;background:linear-gradient(90deg,var(--accent),var(--accent-2))}

/* Testimonials / FAQ / CTA / form */
.quote{font-size:1.05rem}
.quote::before{content:"“";color:var(--accent);font-size:2rem;line-height:0;vertical-align:-.35em;margin-right:4px}
.person{display:flex;align-items:center;gap:12px;margin-top:18px}
.avatar{
  width:46px;height:46px;border-radius:50%;flex:none;display:grid;place-items:center;
  background:linear-gradient(135deg,var(--accent),var(--accent-2));color:#fff;font-weight:800;
}
.person .role{color:var(--muted);font-size:.9rem}
details{
  background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);
  padding:18px 22px;margin-bottom:12px;
}
summary{font-weight:700;cursor:pointer}
details p{color:var(--muted);margin-top:10px}
.cta-band{
  text-align:center;border-radius:calc(var(--radius) * 1.4);color:#fff;
  padding:calc(52px * var(--space-scale)) 24px;
  background:linear-gradient(135deg,var(--accent),var(--accent-2));
  box-shadow:0 12px var(--shadow-blur) var(--shadow-color);
}
.cta-band h2{font-size:clamp(1.5rem,4vw,2.1rem);margin-bottom:8px}
.cta-band p{opacity:.92;margin-bottom:24px}
.cta-band .btn{background:#fff;color:var(--accent-2)}
.form-card{max-width:560px;margin:0 auto}
.field{margin-bottom:16px;text-align:left}
.field label{display:block;font-weight:700;margin-bottom:6px}
.field input,.field textarea,.field select{
  width:100%;padding:13px 16px;border:1px solid var(--border);border-radius:calc(var(--radius) * .7);
  background:var(--bg);color:var(--text);font:inherit;
}
.field input:focus,.field textarea:focus{border-color:var(--accent);outline:none;box-shadow:0 0 0 3px var(--accent-soft)}
.form-ok{display:none;margin-top:16px;background:var(--accent-soft);color:var(--accent);font-weight:700;padding:12px 16px;border-radius:calc(var(--radius) * .7)}

/* Footer */
.site-footer{border-top:1px solid var(--border);padding:calc(40px * var(--space-scale)) 0;color:var(--muted);background:var(--surface)}
.footer-in{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap;align-items:center}

/* Dashboard layout */
.dash{display:grid;grid-template-columns:var(--sidebar-w) 1fr;min-height:100vh}
.sidebar{
  background:var(--surface);border-right:1px solid var(--border);
  padding:calc(var(--header-pad) + 6px) 18px;position:sticky;top:0;height:100vh;
  display:flex;flex-direction:column;gap:6px;
}
.sidebar .brand{margin-bottom:22px}
.side-link{
  display:flex;gap:12px;align-items:center;padding:12px 14px;border-radius:calc(var(--radius) * .7);
  color:var(--muted);font-weight:600;
}
.side-link:hover{background:var(--accent-soft);color:var(--accent);text-decoration:none}
.side-link.active{background:linear-gradient(135deg,var(--accent),var(--accent-2));color:#fff}
.dash-main{padding:calc(28px * var(--space-scale));display:grid;gap:calc(24px * var(--space-scale));align-content:start;min-width:0}
.dash-top{display:flex;align-items:center;gap:16px}
.dash-top h1{font-size:1.6rem;letter-spacing:-.01em}
.dash-top .spacer{flex:1}
.panel{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:calc(24px * var(--space-scale));box-shadow:0 6px var(--shadow-blur) var(--shadow-color)}
.panel h2{font-size:1.15rem;margin-bottom:18px}
.dash .stats{grid-template-columns:repeat(4,1fr)}
/* React dashboard me Section component yahi classes use karta hai — padding dashboard-jaisi rakho */
.dash-main .section{padding:0;background:transparent}
.dash-main .section .wrap{max-width:none;padding:0}
.dash-main .section-head{text-align:left;margin:0 0 18px}

/* Mobile app layout */
.phone-zone{display:grid;grid-template-columns:1.1fr .9fr;gap:48px;align-items:center;padding:var(--hero-pad) 0}
.phone-zone .hero-copy{text-align:left}
.phone-zone .hero-copy h1{font-size:clamp(2rem,5vw,var(--hero-font));line-height:1.15;margin-bottom:16px}
.phone-zone .sub{color:var(--muted);font-size:1.12rem;margin-bottom:28px}
.phone{
  width:min(360px,100%);margin:0 auto;background:var(--surface);border:1px solid var(--border);
  border-radius:44px;padding:14px;box-shadow:0 24px calc(var(--shadow-blur) * 2) var(--shadow-color);
}
.phone-screen{background:var(--bg);border-radius:34px;overflow:hidden;display:flex;flex-direction:column;min-height:600px}
.phone-status{display:flex;justify-content:space-between;padding:14px 22px 4px;font-size:.82rem;color:var(--muted);font-weight:700}
.phone-body{padding:14px 18px 18px;display:grid;gap:16px;flex:1;align-content:start}
.phone-greet{font-weight:800;font-size:1.15rem}
.balance-card{
  border-radius:calc(var(--radius) * 1.2);color:#fff;padding:22px;
  background:linear-gradient(135deg,var(--accent),var(--accent-2));
  box-shadow:0 12px var(--shadow-blur) var(--shadow-color);
}
.balance-card .lbl{opacity:.85;font-size:.88rem}
.balance-card .amt{font-size:2rem;font-weight:800;letter-spacing:-.02em}
.quick{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;text-align:center;font-size:.8rem;font-weight:600;color:var(--muted)}
.quick .q-icon{
  width:54px;height:54px;margin:0 auto 6px;border-radius:calc(var(--radius) * .9);
  background:var(--accent-soft);display:grid;place-items:center;font-size:1.4rem;
}
.phone .row{padding:13px 16px}
.bottom-nav{
  display:grid;grid-template-columns:repeat(4,1fr);text-align:center;
  border-top:1px solid var(--border);background:var(--surface);padding:10px 6px 14px;
  font-size:.78rem;font-weight:700;color:var(--muted);
}
.bottom-nav .active{color:var(--accent)}
.bottom-nav .b-icon{display:block;font-size:1.25rem;margin-bottom:2px}

/* Utility-ish helpers (React stack me bhi yahi CSS chalta hai, Tailwind CDN nahi chahiye) */
.flex{display:flex}.items-center{align-items:center}.justify-between{justify-content:space-between}
.gap-2{gap:8px}.gap-4{gap:16px}.p-4{padding:16px}.mt-4{margin-top:16px}.mb-4{margin-bottom:16px}
.text-center{text-align:center}.font-bold{font-weight:700}.text-muted{color:var(--muted)}
.w-full{width:100%}.hidden{display:none}

/* Responsive */
@media (max-width:960px){
  .grid-3,.grid-4{grid-template-columns:repeat(2,1fr)}
  .stats,.dash .stats{grid-template-columns:repeat(2,1fr)}
  .phone-zone{grid-template-columns:1fr;text-align:center}
  .phone-zone .hero-copy{text-align:center}
  .dash{grid-template-columns:1fr}
  .sidebar{
    position:static;height:auto;flex-direction:row;flex-wrap:wrap;align-items:center;
    border-right:0;border-bottom:1px solid var(--border);
  }
  .sidebar .brand{margin-bottom:0;margin-right:auto}
  .side-link{padding:8px 12px}
}
@media (max-width:640px){
  .grid-3,.grid-4,.grid-2{grid-template-columns:1fr}
  .stats,.dash .stats{grid-template-columns:1fr 1fr}
  .main-nav{
    display:none;position:absolute;top:100%;left:0;right:0;flex-direction:column;
    background:var(--surface);border-bottom:1px solid var(--border);padding:16px 20px;gap:14px;
  }
  .main-nav.open{display:flex}
  .nav-toggle{display:grid}
  .plan.hot{transform:none}
  .hero{padding-top:calc(var(--hero-pad) * .65)}
}
@media (prefers-reduced-motion:reduce){
  *{transition:none!important;scroll-behavior:auto!important}
}
`;
}

/* ------------------------------------------------------------------ */
/* HTML rendering                                                      */
/* ------------------------------------------------------------------ */

function sectionHead(s) {
  if (!s.title) return '';
  return '<div class="section-head"><h2>' + esc(s.title) + '</h2>' +
    (s.sub ? '<p>' + esc(s.sub) + '</p>' : '') + '</div>';
}

function renderSectionHtml(s, hindi, index) {
  const alt = index % 2 === 1 ? ' alt' : '';
  const wrap = (inner) => '<section class="section' + alt + '"><div class="wrap">' + inner + '</div></section>';
  const buyLabel = hindi ? 'अभी ख़रीदें' : 'Buy now';
  const popular = hindi ? 'लोकप्रिय' : 'Popular';

  switch (s.type) {
    case 'hero':
      return '<section class="hero"><div class="wrap">' +
        (s.badge ? '<span class="badge">' + esc(s.badge) + '</span>' : '') +
        '<h1>' + esc(s.title) + '</h1><p class="sub">' + esc(s.sub) + '</p>' +
        '<div class="hero-ctas"><a class="btn btn-primary" href="#start">' + esc(s.cta1) + '</a>' +
        '<a class="btn btn-ghost" href="#more">' + esc(s.cta2) + '</a></div>' +
        (s.points && s.points.length
          ? '<div class="hero-points">' + s.points.map((p) => '<span>' + esc(p) + '</span>').join('') + '</div>' : '') +
        '</div></section>';

    case 'stats':
      return wrap('<div class="stats">' + s.items.map(([num, lbl]) =>
        '<div class="stat"><div class="num">' + esc(num) + '</div><div class="lbl">' + esc(lbl) + '</div></div>'
      ).join('') + '</div>');

    case 'features': {
      const cols = s.items.length % 4 === 0 ? 'grid-4' : 'grid-3';
      return wrap(sectionHead(s) + '<div class="grid ' + cols + '">' + s.items.map((f) =>
        '<article class="card"><div class="icon" aria-hidden="true">' + esc(f.icon) + '</div>' +
        '<h3>' + esc(f.title) + '</h3><p>' + esc(f.text) + '</p></article>'
      ).join('') + '</div>');
    }

    case 'cards': {
      const cols = s.items.length % 4 === 0 ? 'grid-4' : 'grid-3';
      return wrap(sectionHead(s) + '<div class="grid ' + cols + '">' + s.items.map((c) => {
        const isVideo = s.kind === 'video';
        const thumb = '<div class="thumb" aria-hidden="true"><span>' + esc(c.icon || '✦') + '</span>' +
          (c.tag ? '<span class="' + (isVideo ? 'duration' : 'tag') + '">' + esc(c.tag) + '</span>' : '') + '</div>';
        return '<article class="card">' + thumb + '<h3>' + esc(c.title) + '</h3>' +
          (c.meta ? '<p class="meta">' + esc(c.meta) + '</p>' : '') +
          (c.price ? '<p class="price">' + esc(c.price) + '</p>' : '') +
          (s.kind === 'product' ? '<button class="btn btn-primary buy" type="button">' + buyLabel + '</button>' : '') +
          '</article>';
      }).join('') + '</div>');
    }

    case 'gallery':
      return wrap(sectionHead(s) + '<div class="grid grid-4">' + s.items.map((g, i) =>
        '<article class="card"><div class="thumb" aria-hidden="true" style="filter:hue-rotate(' + (i * 40) + 'deg)"><span>🖼️</span></div>' +
        '<h3>' + esc(g.title) + '</h3><p class="meta">' + esc(g.meta) + '</p></article>'
      ).join('') + '</div>');

    case 'pricing':
      return wrap(sectionHead(s) + '<div class="grid grid-3">' + s.plans.map((p) =>
        '<article class="card plan' + (p.hot ? ' hot' : '') + '">' +
        (p.hot ? '<span class="hot-tag">' + popular + '</span>' : '') +
        '<div class="plan-name">' + esc(p.name) + '</div>' +
        '<div class="plan-price">' + esc(p.price) + '<small>' + esc(p.period) + '</small></div>' +
        '<ul>' + p.features.map((f) => '<li>' + esc(f) + '</li>').join('') + '</ul>' +
        '<a class="btn ' + (p.hot ? 'btn-primary' : 'btn-ghost') + '" href="#start">' +
        esc(hindi ? 'चुनें' : 'Choose plan') + '</a></article>'
      ).join('') + '</div>');

    case 'table': {
      const table = '<div class="card table-card"><table><thead><tr>' +
        s.head.map((h) => '<th scope="col">' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
        s.rows.map((r) => '<tr>' + r.map((cell, i) =>
          '<td>' + (i === r.length - 1 && r.length > 2 ? '<span class="pill">' + esc(cell) + '</span>' : esc(cell)) + '</td>'
        ).join('') + '</tr>').join('') + '</tbody></table></div>';
      return wrap(sectionHead(s) + table);
    }

    case 'chart':
      return wrap(sectionHead(s) + '<div class="card"><div class="chart" role="img" aria-label="' + esc(s.title) + '">' +
        s.bars.map(([lbl, pct]) =>
          '<div class="bar-col"><div class="bar" style="height:' + clamp(Number(pct) || 0, 4, 100) + '%"></div><span>' + esc(lbl) + '</span></div>'
        ).join('') + '</div></div>');

    case 'list':
      return wrap(sectionHead(s) + '<div class="rows">' + s.items.map((it) =>
        '<div class="row"><span class="icon" aria-hidden="true">' + esc(it.icon) + '</span>' +
        '<div class="grow"><strong>' + esc(it.title) + '</strong><div class="meta">' + esc(it.meta) + '</div></div>' +
        '<span class="pill">' + esc(it.right) + '</span></div>'
      ).join('') + '</div>');

    case 'skills':
      return wrap(sectionHead(s) + '<div class="grid grid-2"><div>' +
        s.items.slice(0, Math.ceil(s.items.length / 2)).map(skillHtml).join('') + '</div><div>' +
        s.items.slice(Math.ceil(s.items.length / 2)).map(skillHtml).join('') + '</div></div>');

    case 'testimonials':
      return wrap(sectionHead(s) + '<div class="grid grid-3">' + s.items.map((t) =>
        '<figure class="card"><blockquote class="quote">' + esc(t.text) + '</blockquote>' +
        '<figcaption class="person"><span class="avatar" aria-hidden="true">' + esc(String(t.name).trim().charAt(0)) + '</span>' +
        '<span><strong>' + esc(t.name) + '</strong><div class="role">' + esc(t.role) + '</div></span></figcaption></figure>'
      ).join('') + '</div>');

    case 'faq':
      return wrap(sectionHead(s) + '<div style="max-width:760px;margin:0 auto">' + s.items.map(([q, a]) =>
        '<details><summary>' + esc(q) + '</summary><p>' + esc(a) + '</p></details>'
      ).join('') + '</div>');

    case 'cta':
      return wrap('<div class="cta-band"><h2>' + esc(s.title) + '</h2><p>' + esc(s.sub) + '</p>' +
        '<a class="btn" href="#start">' + esc(s.button) + '</a></div>');

    case 'form':
      return '<section class="section' + alt + '" id="start"><div class="wrap">' + sectionHead(s) +
        '<form class="card form-card" data-demo-form>' +
        s.fields.map((f, i) => {
          const id = 'f-' + index + '-' + i;
          const input = f.type === 'textarea'
            ? '<textarea id="' + id + '" rows="4" placeholder="' + esc(f.ph || '') + '" required></textarea>'
            : '<input id="' + id + '" type="' + esc(f.type || 'text') + '" placeholder="' + esc(f.ph || '') + '" required>';
          return '<div class="field"><label for="' + id + '">' + esc(f.label) + '</label>' + input + '</div>';
        }).join('') +
        '<button class="btn btn-primary w-full" type="submit">' + esc(s.button) + '</button>' +
        '<p class="form-ok" role="status">' +
        esc(hindi ? 'धन्यवाद! आपका संदेश मिल गया है।' : 'Thank you! Your message has been received.') +
        '</p></form></div></section>';

    default:
      return '';
  }
}

function skillHtml([label, pct]) {
  const p = clamp(Number(pct) || 0, 0, 100);
  return '<div class="skill"><div class="skill-head"><span>' + esc(label) + '</span><span>' + p + '%</span></div>' +
    '<div class="skill-track" role="progressbar" aria-valuenow="' + p + '" aria-valuemin="0" aria-valuemax="100" aria-label="' + esc(label) + '">' +
    '<div class="skill-fill" style="width:' + p + '%"></div></div></div>';
}

const SIDE_ICONS = ['🏠', '📦', '👥', '🛍️', '📊', '⚙️', '📄', '🔔'];

function buildIndexHtml({ name, description, hindi, content, defaultTheme }) {
  const lang = hindi ? 'hi' : 'en';
  const initial = esc(String(name).trim().charAt(0).toUpperCase() || 'A');
  const themeLabel = hindi ? 'डार्क / लाइट मोड बदलें' : 'Toggle dark / light mode';
  const menuLabel = hindi ? 'मेनू खोलें' : 'Open menu';
  const skipLabel = hindi ? 'मुख्य सामग्री पर जाएँ' : 'Skip to main content';
  const toggleBtn = '<button class="icon-btn" type="button" data-theme-toggle aria-label="' + themeLabel + '" title="' + themeLabel + '">🌙</button>';

  let body = '';
  if (content.layout === 'dashboard') {
    const links = content.nav.map((n, i) =>
      '<a class="side-link' + (i === 0 ? ' active' : '') + '" href="#"><span aria-hidden="true">' +
      SIDE_ICONS[i % SIDE_ICONS.length] + '</span>' + esc(n) + '</a>').join('');
    const panels = content.sections.map((s) => {
      if (s.type === 'stats') {
        return '<div class="stats">' + s.items.map(([num, lbl]) =>
          '<div class="stat"><div class="num">' + esc(num) + '</div><div class="lbl">' + esc(lbl) + '</div></div>').join('') + '</div>';
      }
      // panel ke andar section ka inner hissa reuse karo
      const inner = renderSectionHtml(s, hindi, 0)
        .replace(/^<section[^>]*><div class="wrap">/, '')
        .replace(/<\/div><\/section>$/, '');
      return '<section class="panel">' + inner + '</section>';
    }).join('\n      ');
    body =
      '<div class="dash">\n' +
      '    <aside class="sidebar">\n' +
      '      <a class="brand" href="#"><span class="brand-mark" aria-hidden="true">' + initial + '</span>' + esc(name) + '</a>\n' +
      '      <nav aria-label="Dashboard">' + links + '</nav>\n' +
      '    </aside>\n' +
      '    <main class="dash-main" id="main">\n' +
      '      <div class="dash-top"><h1>' + esc(content.nav[0]) + '</h1><div class="spacer"></div>' + toggleBtn + '</div>\n' +
      '      ' + panels + '\n' +
      '      <footer class="text-muted">' + esc(content.footer) + '</footer>\n' +
      '    </main>\n  </div>';
  } else if (content.layout === 'mobile') {
    const hero = content.sections.find((s) => s.type === 'hero') || {};
    const rest = content.sections.filter((s) => s.type !== 'hero');
    const greet = hindi ? 'नमस्ते, अमीन 👋' : 'Hello, Amin 👋';
    const balanceLbl = hindi ? 'कुल बैलेंस' : 'Total balance';
    const quick = [
      ['📷', hindi ? 'स्कैन करें' : 'Scan'], ['➡️', hindi ? 'भेजें' : 'Pay'],
      ['📱', hindi ? 'रिचार्ज' : 'Recharge'], ['🧾', hindi ? 'बिल' : 'Bills'],
    ];
    const txns = [
      ['🛒', hindi ? 'किराना दुकान' : 'Grocery store', hindi ? 'आज · UPI' : 'Today · UPI', '-₹640'],
      ['💡', hindi ? 'बिजली बिल' : 'Electricity bill', hindi ? 'कल · ऑटो-पे' : 'Yesterday · Auto-pay', '-₹812'],
      ['💰', hindi ? 'वेतन मिला' : 'Salary received', hindi ? '1 तारीख़ · बैंक' : '1st · Bank', '+₹45,000'],
    ];
    const bottomIcons = ['🏠', '💸', '💳', '👤'];
    body =
      '<header class="site-header"><div class="wrap header-in">\n' +
      '    <a class="brand" href="#"><span class="brand-mark" aria-hidden="true">' + initial + '</span>' + esc(name) + '</a>\n' +
      '    <nav class="main-nav" data-nav aria-label="Main">' +
      content.nav.map((n) => '<a href="#more">' + esc(n) + '</a>').join('') + '</nav>\n' +
      '    <div class="header-actions">' + toggleBtn +
      '<button class="icon-btn nav-toggle" type="button" data-nav-toggle aria-label="' + menuLabel + '">☰</button></div>\n' +
      '  </div></header>\n' +
      '  <main id="main">\n' +
      '    <section class="hero"><div class="wrap phone-zone">\n' +
      '      <div class="hero-copy">' +
      (hero.badge ? '<span class="badge">' + esc(hero.badge) + '</span>' : '') +
      '<h1>' + esc(hero.title || name) + '</h1><p class="sub">' + esc(hero.sub || '') + '</p>' +
      '<div class="hero-ctas" style="justify-content:flex-start"><a class="btn btn-primary" href="#more">' + esc(hero.cta1 || '') + '</a>' +
      '<a class="btn btn-ghost" href="#more">' + esc(hero.cta2 || '') + '</a></div>' +
      (hero.points ? '<div class="hero-points" style="justify-content:flex-start">' +
        hero.points.map((p) => '<span>' + esc(p) + '</span>').join('') + '</div>' : '') +
      '</div>\n' +
      '      <div class="phone" role="img" aria-label="' + esc(name) + ' app preview"><div class="phone-screen">\n' +
      '        <div class="phone-status"><span>9:41</span><span>📶 🔋</span></div>\n' +
      '        <div class="phone-body">\n' +
      '          <p class="phone-greet">' + greet + '</p>\n' +
      '          <div class="balance-card"><div class="lbl">' + balanceLbl + '</div><div class="amt">₹24,580</div>' +
      '<div class="lbl">' + esc(name) + ' ···· 4021</div></div>\n' +
      '          <div class="quick">' + quick.map(([ic, lb]) =>
        '<div><div class="q-icon" aria-hidden="true">' + ic + '</div>' + esc(lb) + '</div>').join('') + '</div>\n' +
      '          <div class="rows">' + txns.map(([ic, t, m, amt]) =>
        '<div class="row"><span class="icon" aria-hidden="true">' + ic + '</span>' +
        '<div class="grow"><strong>' + esc(t) + '</strong><div class="meta">' + esc(m) + '</div></div>' +
        '<strong>' + esc(amt) + '</strong></div>').join('') + '</div>\n' +
      '        </div>\n' +
      '        <nav class="bottom-nav" aria-label="App">' + content.nav.map((n, i) =>
        '<span class="' + (i === 0 ? 'active' : '') + '"><span class="b-icon" aria-hidden="true">' +
        bottomIcons[i % bottomIcons.length] + '</span>' + esc(n) + '</span>').join('') + '</nav>\n' +
      '      </div></div>\n' +
      '    </div></section>\n' +
      '    <div id="more">' + rest.map((s, i) => renderSectionHtml(s, hindi, i)).join('\n') + '</div>\n' +
      '  </main>\n' +
      '  <footer class="site-footer"><div class="wrap footer-in"><span>© <span data-year></span> ' + esc(name) +
      '</span><span>' + esc(content.footer) + '</span></div></footer>';
  } else {
    body =
      '<header class="site-header"><div class="wrap header-in">\n' +
      '    <a class="brand" href="#"><span class="brand-mark" aria-hidden="true">' + initial + '</span>' + esc(name) + '</a>\n' +
      '    <nav class="main-nav" data-nav aria-label="Main">' +
      content.nav.map((n) => '<a href="#more">' + esc(n) + '</a>').join('') + '</nav>\n' +
      '    <div class="header-actions">' + toggleBtn +
      '<button class="icon-btn nav-toggle" type="button" data-nav-toggle aria-label="' + menuLabel + '">☰</button></div>\n' +
      '  </div></header>\n' +
      '  <main id="main">\n    <div id="more">\n' +
      content.sections.map((s, i) => renderSectionHtml(s, hindi, i)).join('\n') +
      '\n    </div>\n  </main>\n' +
      '  <footer class="site-footer"><div class="wrap footer-in"><span>© <span data-year></span> ' + esc(name) +
      '</span><span>' + esc(content.footer) + '</span></div></footer>';
  }

  return '<!DOCTYPE html>\n' +
    '<html lang="' + lang + '" data-theme="' + (defaultTheme === 'dark' ? 'dark' : 'light') + '">\n' +
    '<head>\n' +
    '  <meta charset="UTF-8">\n' +
    '  <meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '  <title>' + esc(name) + '</title>\n' +
    (description ? '  <meta name="description" content="' + esc(description) + '">\n' : '') +
    '  <script>(function(){try{var t=localStorage.getItem(\'theme\')||\'' + defaultTheme + '\';' +
    'if(t===\'auto\'){t=window.matchMedia(\'(prefers-color-scheme: dark)\').matches?\'dark\':\'light\';}' +
    'document.documentElement.setAttribute(\'data-theme\',t);}catch(e){}})();</script>\n' +
    '  <link rel="stylesheet" href="style.css">\n' +
    '</head>\n<body>\n' +
    '  <a class="skip" href="#main">' + skipLabel + '</a>\n  ' +
    body + '\n' +
    '  <script src="app.js"></script>\n' +
    '</body>\n</html>\n';
}

function buildAppJs(hindi) {
  return `// ${hindi ? 'थीम टॉगल, मोबाइल मेनू और डेमो फ़ॉर्म — सब ऑफ़लाइन चलता है।' : 'Theme toggle, mobile menu and demo forms — all offline.'}
(function () {
  'use strict';
  var root = document.documentElement;

  function currentTheme() {
    return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }
  function paintToggle() {
    var dark = currentTheme() === 'dark';
    document.querySelectorAll('[data-theme-toggle]').forEach(function (btn) {
      btn.textContent = dark ? '☀️' : '🌙';
      btn.setAttribute('aria-pressed', String(dark));
    });
  }
  document.querySelectorAll('[data-theme-toggle]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('theme', next); } catch (e) { /* private mode */ }
      paintToggle();
    });
  });
  paintToggle();

  var navToggle = document.querySelector('[data-nav-toggle]');
  var nav = document.querySelector('[data-nav]');
  if (navToggle && nav) {
    navToggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      navToggle.setAttribute('aria-expanded', String(open));
    });
    nav.addEventListener('click', function () { nav.classList.remove('open'); });
  }

  // Demo form: page reload nahi hoga, sirf dhanyavaad message dikhega.
  document.querySelectorAll('[data-demo-form]').forEach(function (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var ok = form.querySelector('.form-ok');
      if (ok) ok.style.display = 'block';
      form.reset();
    });
  });

  document.querySelectorAll('[data-year]').forEach(function (el) {
    el.textContent = String(new Date().getFullYear());
  });
})();
`;
}

/* ------------------------------------------------------------------ */
/* React (Vite) stack                                                  */
/* ------------------------------------------------------------------ */

function buildAppJsx({ name, hindi, content, defaultTheme }) {
  const site = {
    name,
    layout: content.layout,
    nav: content.nav,
    sections: content.sections,
    footer: content.footer,
    buyLabel: hindi ? 'अभी ख़रीदें' : 'Buy now',
    popularLabel: hindi ? 'लोकप्रिय' : 'Popular',
    chooseLabel: hindi ? 'चुनें' : 'Choose plan',
    formOk: hindi ? 'धन्यवाद! आपका संदेश मिल गया है।' : 'Thank you! Your message has been received.',
    themeLabel: hindi ? 'डार्क / लाइट मोड बदलें' : 'Toggle dark / light mode',
    phone: content.layout === 'mobile' ? {
      greet: hindi ? 'नमस्ते, अमीन 👋' : 'Hello, Amin 👋',
      balanceLbl: hindi ? 'कुल बैलेंस' : 'Total balance',
      quick: [['📷', hindi ? 'स्कैन करें' : 'Scan'], ['➡️', hindi ? 'भेजें' : 'Pay'],
              ['📱', hindi ? 'रिचार्ज' : 'Recharge'], ['🧾', hindi ? 'बिल' : 'Bills']],
      txns: [
        ['🛒', hindi ? 'किराना दुकान' : 'Grocery store', hindi ? 'आज · UPI' : 'Today · UPI', '-₹640'],
        ['💡', hindi ? 'बिजली बिल' : 'Electricity bill', hindi ? 'कल · ऑटो-पे' : 'Yesterday · Auto-pay', '-₹812'],
        ['💰', hindi ? 'वेतन मिला' : 'Salary received', hindi ? '1 तारीख़ · बैंक' : '1st · Bank', '+₹45,000'],
      ],
      bottomIcons: ['🏠', '💸', '💳', '👤'],
    } : null,
  };

  return `import { useEffect, useState } from 'react';

// Saara content yahi hai — text badalna ho to yahi edit karo.
const SITE = ${JSON.stringify(site, null, 2)};

const SIDE_ICONS = ${JSON.stringify(SIDE_ICONS)};

function Head({ s }) {
  if (!s.title) return null;
  return (
    <div className="section-head">
      <h2>{s.title}</h2>
      {s.sub ? <p>{s.sub}</p> : null}
    </div>
  );
}

function DemoForm({ s }) {
  const [done, setDone] = useState(false);
  return (
    <form
      className="card form-card"
      onSubmit={(e) => { e.preventDefault(); setDone(true); e.target.reset(); }}
    >
      {s.fields.map((f, i) => (
        <div className="field" key={i}>
          <label htmlFor={'f-' + i}>{f.label}</label>
          {f.type === 'textarea'
            ? <textarea id={'f-' + i} rows="4" placeholder={f.ph || ''} required />
            : <input id={'f-' + i} type={f.type || 'text'} placeholder={f.ph || ''} required />}
        </div>
      ))}
      <button className="btn btn-primary w-full" type="submit">{s.button}</button>
      {done ? <p className="form-ok" style={{ display: 'block' }} role="status">{SITE.formOk}</p> : null}
    </form>
  );
}

function Section({ s, index }) {
  const alt = index % 2 === 1 ? ' alt' : '';
  const wrap = (inner) => (
    <section className={'section' + alt}><div className="wrap">{inner}</div></section>
  );

  switch (s.type) {
    case 'hero':
      return (
        <section className="hero"><div className="wrap">
          {s.badge ? <span className="badge">{s.badge}</span> : null}
          <h1>{s.title}</h1>
          <p className="sub">{s.sub}</p>
          <div className="hero-ctas">
            <a className="btn btn-primary" href="#start">{s.cta1}</a>
            <a className="btn btn-ghost" href="#more">{s.cta2}</a>
          </div>
          {s.points ? (
            <div className="hero-points">{s.points.map((p, i) => <span key={i}>{p}</span>)}</div>
          ) : null}
        </div></section>
      );
    case 'stats':
      return wrap(
        <div className="stats">
          {s.items.map(([num, lbl], i) => (
            <div className="stat" key={i}><div className="num">{num}</div><div className="lbl">{lbl}</div></div>
          ))}
        </div>
      );
    case 'features':
      return wrap(<>
        <Head s={s} />
        <div className={'grid ' + (s.items.length % 4 === 0 ? 'grid-4' : 'grid-3')}>
          {s.items.map((f, i) => (
            <article className="card" key={i}>
              <div className="icon" aria-hidden="true">{f.icon}</div>
              <h3>{f.title}</h3><p>{f.text}</p>
            </article>
          ))}
        </div>
      </>);
    case 'cards':
      return wrap(<>
        <Head s={s} />
        <div className={'grid ' + (s.items.length % 4 === 0 ? 'grid-4' : 'grid-3')}>
          {s.items.map((c, i) => (
            <article className="card" key={i}>
              <div className="thumb" aria-hidden="true">
                <span>{c.icon || '✦'}</span>
                {c.tag ? <span className={s.kind === 'video' ? 'duration' : 'tag'}>{c.tag}</span> : null}
              </div>
              <h3>{c.title}</h3>
              {c.meta ? <p className="meta">{c.meta}</p> : null}
              {c.price ? <p className="price">{c.price}</p> : null}
              {s.kind === 'product'
                ? <button className="btn btn-primary buy" type="button">{SITE.buyLabel}</button> : null}
            </article>
          ))}
        </div>
      </>);
    case 'gallery':
      return wrap(<>
        <Head s={s} />
        <div className="grid grid-4">
          {s.items.map((g, i) => (
            <article className="card" key={i}>
              <div className="thumb" aria-hidden="true" style={{ filter: 'hue-rotate(' + i * 40 + 'deg)' }}><span>🖼️</span></div>
              <h3>{g.title}</h3><p className="meta">{g.meta}</p>
            </article>
          ))}
        </div>
      </>);
    case 'pricing':
      return wrap(<>
        <Head s={s} />
        <div className="grid grid-3">
          {s.plans.map((p, i) => (
            <article className={'card plan' + (p.hot ? ' hot' : '')} key={i}>
              {p.hot ? <span className="hot-tag">{SITE.popularLabel}</span> : null}
              <div className="plan-name">{p.name}</div>
              <div className="plan-price">{p.price}<small>{p.period}</small></div>
              <ul>{p.features.map((f, j) => <li key={j}>{f}</li>)}</ul>
              <a className={'btn ' + (p.hot ? 'btn-primary' : 'btn-ghost')} href="#start">{SITE.chooseLabel}</a>
            </article>
          ))}
        </div>
      </>);
    case 'table':
      return wrap(<>
        <Head s={s} />
        <div className="card table-card"><table>
          <thead><tr>{s.head.map((h, i) => <th scope="col" key={i}>{h}</th>)}</tr></thead>
          <tbody>
            {s.rows.map((r, i) => (
              <tr key={i}>{r.map((cell, j) => (
                <td key={j}>{j === r.length - 1 && r.length > 2
                  ? <span className="pill">{cell}</span> : cell}</td>
              ))}</tr>
            ))}
          </tbody>
        </table></div>
      </>);
    case 'chart':
      return wrap(<>
        <Head s={s} />
        <div className="card"><div className="chart" role="img" aria-label={s.title}>
          {s.bars.map(([lbl, pct], i) => (
            <div className="bar-col" key={i}>
              <div className="bar" style={{ height: Math.max(4, Math.min(100, pct)) + '%' }} />
              <span>{lbl}</span>
            </div>
          ))}
        </div></div>
      </>);
    case 'list':
      return wrap(<>
        <Head s={s} />
        <div className="rows">
          {s.items.map((it, i) => (
            <div className="row" key={i}>
              <span className="icon" aria-hidden="true">{it.icon}</span>
              <div className="grow"><strong>{it.title}</strong><div className="meta">{it.meta}</div></div>
              <span className="pill">{it.right}</span>
            </div>
          ))}
        </div>
      </>);
    case 'skills': {
      const half = Math.ceil(s.items.length / 2);
      const col = (items) => items.map(([label, pct], i) => (
        <div className="skill" key={i}>
          <div className="skill-head"><span>{label}</span><span>{pct}%</span></div>
          <div className="skill-track" role="progressbar" aria-valuenow={pct}
               aria-valuemin="0" aria-valuemax="100" aria-label={label}>
            <div className="skill-fill" style={{ width: pct + '%' }} />
          </div>
        </div>
      ));
      return wrap(<>
        <Head s={s} />
        <div className="grid grid-2"><div>{col(s.items.slice(0, half))}</div><div>{col(s.items.slice(half))}</div></div>
      </>);
    }
    case 'testimonials':
      return wrap(<>
        <Head s={s} />
        <div className="grid grid-3">
          {s.items.map((t, i) => (
            <figure className="card" key={i}>
              <blockquote className="quote">{t.text}</blockquote>
              <figcaption className="person">
                <span className="avatar" aria-hidden="true">{t.name.trim().charAt(0)}</span>
                <span><strong>{t.name}</strong><div className="role">{t.role}</div></span>
              </figcaption>
            </figure>
          ))}
        </div>
      </>);
    case 'faq':
      return wrap(<>
        <Head s={s} />
        <div style={{ maxWidth: 760, margin: '0 auto' }}>
          {s.items.map(([q, a], i) => (
            <details key={i}><summary>{q}</summary><p>{a}</p></details>
          ))}
        </div>
      </>);
    case 'cta':
      return wrap(
        <div className="cta-band">
          <h2>{s.title}</h2><p>{s.sub}</p>
          <a className="btn" href="#start">{s.button}</a>
        </div>
      );
    case 'form':
      return (
        <section className={'section' + alt} id="start"><div className="wrap">
          <Head s={s} />
          <DemoForm s={s} />
        </div></section>
      );
    default:
      return null;
  }
}

export default function App() {
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('theme') || '${defaultTheme}'; } catch (e) { return '${defaultTheme}'; }
  });
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    let t = theme;
    if (t === 'auto') {
      t = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', t);
  }, [theme]);

  const isDark = theme === 'dark' ||
    (theme === 'auto' && typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const toggleTheme = () => {
    const next = isDark ? 'light' : 'dark';
    setTheme(next);
    try { localStorage.setItem('theme', next); } catch (e) { /* private mode */ }
  };

  const themeBtn = (
    <button className="icon-btn" type="button" onClick={toggleTheme}
            aria-label={SITE.themeLabel} aria-pressed={isDark} title={SITE.themeLabel}>
      {isDark ? '☀️' : '🌙'}
    </button>
  );
  const initial = SITE.name.trim().charAt(0).toUpperCase() || 'A';
  const brand = (
    <a className="brand" href="#">
      <span className="brand-mark" aria-hidden="true">{initial}</span>{SITE.name}
    </a>
  );
  const footer = (
    <footer className="site-footer"><div className="wrap footer-in">
      <span>© {new Date().getFullYear()} {SITE.name}</span>
      <span>{SITE.footer}</span>
    </div></footer>
  );

  if (SITE.layout === 'dashboard') {
    return (
      <div className="dash">
        <aside className="sidebar">
          {brand}
          <nav aria-label="Dashboard">
            {SITE.nav.map((n, i) => (
              <a className={'side-link' + (i === 0 ? ' active' : '')} href="#" key={i}>
                <span aria-hidden="true">{SIDE_ICONS[i % SIDE_ICONS.length]}</span>{n}
              </a>
            ))}
          </nav>
        </aside>
        <main className="dash-main" id="main">
          <div className="dash-top"><h1>{SITE.nav[0]}</h1><div className="spacer" />{themeBtn}</div>
          {SITE.sections.map((s, i) => <Section s={s} index={i} key={i} />)}
          <footer className="text-muted">{SITE.footer}</footer>
        </main>
      </div>
    );
  }

  const header = (
    <header className="site-header"><div className="wrap header-in">
      {brand}
      <nav className={'main-nav' + (navOpen ? ' open' : '')} aria-label="Main">
        {SITE.nav.map((n, i) => (
          <a href="#more" key={i} onClick={() => setNavOpen(false)}>{n}</a>
        ))}
      </nav>
      <div className="header-actions">
        {themeBtn}
        <button className="icon-btn nav-toggle" type="button"
                aria-label="Menu" aria-expanded={navOpen}
                onClick={() => setNavOpen(!navOpen)}>☰</button>
      </div>
    </div></header>
  );

  if (SITE.layout === 'mobile' && SITE.phone) {
    const hero = SITE.sections.find((s) => s.type === 'hero') || {};
    const rest = SITE.sections.filter((s) => s.type !== 'hero');
    const phone = SITE.phone;
    return (
      <>
        {header}
        <main id="main">
          <section className="hero"><div className="wrap phone-zone">
            <div className="hero-copy">
              {hero.badge ? <span className="badge">{hero.badge}</span> : null}
              <h1>{hero.title}</h1>
              <p className="sub">{hero.sub}</p>
              <div className="hero-ctas" style={{ justifyContent: 'flex-start' }}>
                <a className="btn btn-primary" href="#more">{hero.cta1}</a>
                <a className="btn btn-ghost" href="#more">{hero.cta2}</a>
              </div>
              {hero.points ? (
                <div className="hero-points" style={{ justifyContent: 'flex-start' }}>
                  {hero.points.map((p, i) => <span key={i}>{p}</span>)}
                </div>
              ) : null}
            </div>
            <div className="phone" role="img" aria-label={SITE.name + ' app preview'}>
              <div className="phone-screen">
                <div className="phone-status"><span>9:41</span><span>📶 🔋</span></div>
                <div className="phone-body">
                  <p className="phone-greet">{phone.greet}</p>
                  <div className="balance-card">
                    <div className="lbl">{phone.balanceLbl}</div>
                    <div className="amt">₹24,580</div>
                    <div className="lbl">{SITE.name} ···· 4021</div>
                  </div>
                  <div className="quick">
                    {phone.quick.map(([ic, lb], i) => (
                      <div key={i}><div className="q-icon" aria-hidden="true">{ic}</div>{lb}</div>
                    ))}
                  </div>
                  <div className="rows">
                    {phone.txns.map(([ic, t, m, amt], i) => (
                      <div className="row" key={i}>
                        <span className="icon" aria-hidden="true">{ic}</span>
                        <div className="grow"><strong>{t}</strong><div className="meta">{m}</div></div>
                        <strong>{amt}</strong>
                      </div>
                    ))}
                  </div>
                </div>
                <nav className="bottom-nav" aria-label="App">
                  {SITE.nav.map((n, i) => (
                    <span className={i === 0 ? 'active' : ''} key={i}>
                      <span className="b-icon" aria-hidden="true">
                        {phone.bottomIcons[i % phone.bottomIcons.length]}
                      </span>{n}
                    </span>
                  ))}
                </nav>
              </div>
            </div>
          </div></section>
          <div id="more">
            {rest.map((s, i) => <Section s={s} index={i} key={i} />)}
          </div>
        </main>
        {footer}
      </>
    );
  }

  return (
    <>
      {header}
      <main id="main"><div id="more">
        {SITE.sections.map((s, i) => <Section s={s} index={i} key={i} />)}
      </div></main>
      {footer}
    </>
  );
}
`;
}

function buildReadme({ name, preset, stack, hindi }) {
  if (stack === 'react') {
    return `# ${name}

${hindi ? 'React + Vite se bana design. Koi CDN nahi — CSS local hai, offline bhi design dikhega (sirf pehli baar npm install ke liye internet chahiye).'
         : 'A React + Vite design. No CDN — CSS is local, so the design works offline (internet needed only for the first npm install).'}

## Chalao / Run

\`\`\`bash
npm install
npm run dev
\`\`\`

Phir browser me woh address kholo jo terminal dikhaye (aam taur par http://localhost:5173).

Production build ke liye:

\`\`\`bash
npm run build
npm run preview
\`\`\`

## Files

- \`index.html\` — entry page (root div)
- \`src/main.jsx\` — React entry point
- \`src/App.jsx\` — saare sections; upar \`SITE\` object me text badlo
- \`src/index.css\` — design variables (\`--accent\`, \`--header-pad\`, \`--radius\`, ...) + saari styling

## Tailwind ke baare me

Ye design Tailwind CDN par nirbhar nahi hai, taaki offline preview hamesha chale.
\`src/index.css\` me kuch utility-jaisi classes (\`.flex\`, \`.gap-4\`, \`.p-4\`, \`.text-center\`...)
pehle se hain. Agar baad me asli Tailwind chahiye to \`npm install -D tailwindcss @tailwindcss/vite\`
karke jod sakte ho — zaroori nahi hai.

## Theme

Upar right corner wala button dark/light mode badalta hai; pasand \`localStorage\` me save hoti hai.
Preset: \`${preset}\`
`;
  }
  return `# ${name}

${hindi ? 'Shudh HTML + CSS + JavaScript. Koi CDN, koi external font/image nahi — bina internet ke bhi khulta hai.'
         : 'Plain HTML + CSS + JavaScript. No CDN, no external fonts/images — opens without internet.'}

## Chalao / Run

Bas \`index.html\` par double-click karo. Ya local server se:

\`\`\`bash
npx serve .
# ya
python3 -m http.server 8000
\`\`\`

## Files

- \`index.html\` — page ka structure aur content
- \`style.css\` — design; upar \`:root\` me variables (\`--accent\` rang, \`--header-pad\`, \`--radius\`, \`--font-scale\`...) badal kar pura look badal sakte ho
- \`app.js\` — dark/light toggle (localStorage me save), mobile menu, demo form

## Theme

Upar right corner wala button dark/light mode badalta hai.
Preset: \`${preset}\`
`;
}

/* ------------------------------------------------------------------ */
/* generateDesign                                                      */
/* ------------------------------------------------------------------ */

/**
 * @param {object} [opts]
 * @param {string} [opts.preset='landing']  PRESETS me se ek id
 * @param {'html'|'react'} [opts.stack='html']
 * @param {string} [opts.name]              site/app ka naam
 * @param {string} [opts.description]       hero me dikhne wala varnan
 * @param {boolean} [opts.hindi=false]      true = Devanagari content
 * @param {string} [opts.theme='auto']      'auto' | 'dark' | 'light' |
 *                                          rang ka naam (blue/neela/saffron...)
 * @returns {{preset:string, stack:string, name:string, previewPath:string,
 *            files:{path:string,content:string}[], notes:string[]}}
 */
function generateDesign(opts) {
  const o = opts || {};
  const notes = [];

  let preset = String(o.preset || 'landing').toLowerCase();
  if (!PRESETS.some((p) => p.id === preset)) {
    notes.push('Preset "' + preset + '" nahi mila, isliye generic landing bana diya. ' +
      'Available presets: ' + PRESETS.map((p) => p.id).join(', ') + '.');
    preset = 'landing';
  }

  const stack = String(o.stack || 'html').toLowerCase() === 'react' ? 'react' : 'html';
  const hindi = Boolean(o.hindi);
  const name = String(o.name || '').trim() || PRESET_DEFAULT_NAME[preset];
  const description = String(o.description || '').trim();

  // theme: auto/dark/light, ya rang ka naam bhi chalega (accent badal jayega)
  let defaultTheme = 'auto';
  let accentPair = PRESET_ACCENT[preset];
  const themeRaw = String(o.theme || 'auto').toLowerCase().trim();
  if (themeRaw === 'dark' || themeRaw === 'light') {
    defaultTheme = themeRaw;
  } else if (COLOURS[themeRaw]) {
    accentPair = COLOURS[themeRaw];
    notes.push('Theme rang "' + themeRaw + '" accent colour ke roop me lagaya gaya hai.');
  } else if (themeRaw !== 'auto') {
    notes.push('Theme "' + themeRaw + '" samajh nahi aaya, auto (system ke hisaab se) rakha hai.');
  }

  const content = presetContent(preset, hindi, name, description);
  const css = buildCss(accentPair[0], accentPair[1]);
  const readme = buildReadme({ name, preset, stack, hindi });

  let files;
  if (stack === 'react') {
    const pkg = {
      name: slugify(name, preset + '-design'),
      private: true,
      version: '1.0.0',
      type: 'module',
      scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
      dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1' },
      devDependencies: { '@vitejs/plugin-react': '^4.3.1', vite: '^5.4.0' },
    };
    files = [
      { path: 'index.html', content:
        '<!DOCTYPE html>\n<html lang="' + (hindi ? 'hi' : 'en') + '" data-theme="' +
        (defaultTheme === 'dark' ? 'dark' : 'light') + '">\n<head>\n' +
        '  <meta charset="UTF-8">\n' +
        '  <meta name="viewport" content="width=device-width, initial-scale=1">\n' +
        '  <title>' + esc(name) + '</title>\n' +
        (description ? '  <meta name="description" content="' + esc(description) + '">\n' : '') +
        '</head>\n<body>\n  <div id="root"></div>\n' +
        '  <script type="module" src="/src/main.jsx"></script>\n' +
        '</body>\n</html>\n' },
      { path: 'src/main.jsx', content:
        "import React from 'react';\n" +
        "import { createRoot } from 'react-dom/client';\n" +
        "import App from './App.jsx';\n" +
        "import './index.css';\n\n" +
        "createRoot(document.getElementById('root')).render(\n" +
        '  <React.StrictMode>\n    <App />\n  </React.StrictMode>\n);\n' },
      { path: 'src/App.jsx', content: buildAppJsx({ name, hindi, content, defaultTheme }) },
      { path: 'src/index.css', content: css },
      { path: 'package.json', content: JSON.stringify(pkg, null, 2) + '\n' },
      { path: 'README.md', content: readme },
    ];
    notes.push('React stack hai: pehle "npm install", phir "npm run dev". ' +
      'Tailwind CDN nahi hai — CSS local hai, offline preview chalega.');
  } else {
    files = [
      { path: 'index.html', content: buildIndexHtml({ name, description, hindi, content, defaultTheme }) },
      { path: 'style.css', content: css },
      { path: 'app.js', content: buildAppJs(hindi) },
      { path: 'README.md', content: readme },
    ];
    notes.push('index.html double-click karke kholo — bina internet ke chalega, koi CDN nahi hai.');
  }

  notes.push('Dark/light toggle upar right corner me hai; pasand localStorage me save hoti hai.');
  notes.push('Badlav ke liye iterateDesign ko bolo, jaise: "header bada karo", "colour neela karo", ' +
    '"dark mode default karo", "font bada", "rounded zyada".');
  if (hindi) notes.push('Content Hindi (Devanagari) me hai; naam jaisa diya tha waisa hi rakha hai.');

  return { preset, stack, name, previewPath: 'index.html', files, notes };
}

/* ------------------------------------------------------------------ */
/* iterateDesign — Hindi/Hinglish/English heuristic edits              */
/* ------------------------------------------------------------------ */

const BIG_WORDS = ['bada', 'badi', 'bade', 'big', 'bigger', 'larger', 'large', 'increase',
  'zyada', 'jada', 'more', 'expand', 'chauda', 'chaudi', 'wide', 'wider', 'mota', 'badhao', 'badha'];
const SMALL_WORDS = ['chhota', 'chota', 'chhoti', 'choti', 'small', 'smaller', 'kam', 'less',
  'decrease', 'patla', 'patli', 'sankra', 'narrow', 'ghatao', 'ghata', 'halka', 'halki'];

function wordRe(words) {
  return new RegExp('\\b(' + words.join('|') + ')\\b', 'g');
}

/**
 * Keyword ke aas-paas (±45 chars) bada/chhota dhoondho, taaki
 * "header bada, font chhota" jaise combined instruction sahi chale.
 * Direction na mile to default 'big' (zyada) — change message me saaf likha jata hai.
 */
function directionNear(text, keywordIndex, keywordLength) {
  const from = Math.max(0, keywordIndex - 45);
  const window = text.slice(from, keywordIndex + keywordLength + 45);
  const kwPos = keywordIndex - from;
  let best = null;
  for (const [dir, words] of [['big', BIG_WORDS], ['small', SMALL_WORDS]]) {
    const re = wordRe(words);
    let m;
    while ((m = re.exec(window)) !== null) {
      const dist = Math.abs(m.index - kwPos);
      if (!best || dist < best.dist) best = { dir, dist };
    }
  }
  return best ? best.dir : 'big';
}

function findKeyword(text, keywords) {
  for (const kw of keywords) {
    const re = new RegExp('\\b' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
    const m = re.exec(text);
    if (m) return { index: m.index, length: m[0].length, keyword: kw };
  }
  return null;
}

function getVar(css, name) {
  const m = new RegExp('--' + name + '\\s*:\\s*([^;]+);').exec(css);
  return m ? m[1].trim() : null;
}

function setVar(css, name, value) {
  const re = new RegExp('(--' + name + '\\s*:\\s*)([^;]+)(;)');
  if (re.test(css)) return css.replace(re, '$1' + value + '$3');
  if (/:root\s*\{/.test(css)) {
    return css.replace(/:root\s*\{/, ':root{\n  --' + name + ':' + value + ';');
  }
  return ':root{\n  --' + name + ':' + value + ';\n}\n' + css;
}

/** Numeric CSS variable ko scale karo. Returns {css, from, to} ya null. */
function scaleVar(css, name, factor, fallback, min, max, unit) {
  const raw = getVar(css, name);
  const current = raw !== null && !Number.isNaN(parseFloat(raw)) ? parseFloat(raw) : fallback;
  let next = clamp(current * factor, min, max);
  next = unit ? Math.round(next) : Math.round(next * 100) / 100;
  if (next === current) return null;
  return { css: setVar(css, name, String(next) + unit), from: current, to: next };
}

const ITERATE_EXAMPLES =
  'Examples: "header bada karo", "colour neela karo", "dark mode default karo", ' +
  '"font bada", "rounded zyada", "spacing kam", "button bada", "hero bada", ' +
  '"sidebar chauda", "shadow zyada", "rang gulabi karo".';

/**
 * @param {object} args
 * @param {{path:string,content:string}[]|Object<string,string>} args.files
 * @param {string} args.instruction  Hindi/Hinglish/English instruction
 * @returns {{files:{path:string,content:string}[], changes:string[], explanation:string}}
 *          files me sirf badli hui files aati hain.
 */
function iterateDesign(args) {
  const a = args || {};
  const instruction = String(a.instruction || '').trim();
  const text = ' ' + instruction.toLowerCase() + ' ';

  // files normalize: array ya {path: content} dono chalenge
  let input = [];
  if (Array.isArray(a.files)) {
    input = a.files
      .filter((f) => f && typeof f.path === 'string')
      .map((f) => ({ path: f.path, content: String(f.content == null ? '' : f.content) }));
  } else if (a.files && typeof a.files === 'object') {
    input = Object.keys(a.files).map((path) => ({ path, content: String(a.files[path] == null ? '' : a.files[path]) }));
  }

  if (!instruction) {
    return { files: [], changes: [], explanation: 'Instruction khaali hai. ' + ITERATE_EXAMPLES };
  }
  if (!input.length) {
    return { files: [], changes: [],
      explanation: 'Koi file nahi mili — pehle generateDesign se design banao, phir uski files yahan do.' };
  }

  const changed = new Map(); // path -> new content
  const changes = [];
  const understood = []; // instruction samjhi, lekin value pehle se wahi thi (no-op)
  const work = new Map(input.map((f) => [f.path, f.content]));
  const cssPath = input.map((f) => f.path).find((p) => /(^|\/)(style|index)\.css$/.test(p)) ||
    input.map((f) => f.path).find((p) => p.endsWith('.css'));
  let css = cssPath ? work.get(cssPath) : null;

  const applyCss = (result, message) => {
    if (result && result.css !== css) {
      css = result.css;
      changes.push(message);
      return true;
    }
    return false;
  };

  /* --- Rang (colour) --- */
  const colourHit = findKeyword(text, Object.keys(COLOURS).concat(['white', 'safed']));
  const wantsBg = /\b(background|bg|pichla|peechhe)\b/.test(text);
  let themeTarget = null; // 'dark' | 'light'

  if (colourHit) {
    const colourName = colourHit.keyword;
    if (colourName === 'white' || colourName === 'safed') {
      // Safed accent button par dikhega nahi — iska matlab aam taur par light/safed background hota hai.
      themeTarget = 'light';
      if (css !== null) {
        const next = setVar(css, 'bg', '#ffffff');
        if (next !== css) { css = next; changes.push('Background safed (white) kar diya aur light mode default set kiya.'); }
      }
    } else if (wantsBg && (colourName === 'black' || colourName === 'kala' || colourName === 'kali')) {
      themeTarget = 'dark';
      changes.push('Background kala chahiye tha, isliye dark mode default kar diya (text padhne layak rahega).');
    } else if (css !== null) {
      const pair = COLOURS[colourName];
      if (wantsBg) {
        const next = setVar(css, 'bg', 'color-mix(in srgb,' + pair[0] + ' 8%,#ffffff)');
        if (next !== css) { css = next; changes.push('Background par halka ' + colourName + ' rang laga diya.'); }
      } else {
        let next = setVar(css, 'accent', pair[0]);
        next = setVar(next, 'accent-2', pair[1]);
        if (next !== css) {
          css = next;
          changes.push('Colour ' + colourName + ' kar diya (accent ' + pair[0] + '). ' +
            'Button, heading aur highlight sab isi rang ke ho gaye.');
        } else {
          understood.push('Colour pehle se hi ' + colourName + ' hai, isliye kuch badalna nahi pada.');
        }
      }
    }
  }

  /* --- Dark / light mode default --- */
  // "dark blue" jaisi rang wali baat ko dark mode na samjho
  const darkBlueLike = /\b(dark|light)\s+(blue|neela|green|hara|red|laal|purple|baingani|pink|gulabi)\b/.test(text);
  if (!darkBlueLike) {
    if (/\b(dark|andhera)\b/.test(text) && !themeTarget) themeTarget = 'dark';
    else if (/\b(light|ujala|ujla)\b/.test(text) && !themeTarget) themeTarget = 'light';
  }

  if (themeTarget) {
    let touched = false;
    for (const f of input) {
      // CSS ko haath mat lagao — wahan [data-theme="dark"] selector hai, default nahi.
      if (f.path.endsWith('.css')) continue;
      let content = work.get(f.path);
      const before = content;
      if (f.path.endsWith('.html')) {
        content = content.replace(/data-theme="(light|dark|auto)"/g, 'data-theme="' + themeTarget + '"');
      }
      content = content.replace(
        /(localStorage\.getItem\('theme'\)\s*\|\|\s*')(auto|light|dark)(')/g,
        '$1' + themeTarget + '$3');
      content = content.replace(
        /(catch \(e\) \{ return ')(auto|light|dark)('; \})/g,
        '$1' + themeTarget + '$3');
      if (content !== before) { work.set(f.path, content); changed.set(f.path, content); touched = true; }
    }
    if (touched) {
      changes.push((themeTarget === 'dark' ? 'Dark' : 'Light') +
        ' mode default kar diya — page pehli baar isi mode me khulega ' +
        '(user toggle kare to uski pasand localStorage me save rahegi).');
    } else if (input.some((f) => /data-theme=|getItem\('theme'\)/.test(f.content))) {
      understood.push((themeTarget === 'dark' ? 'Dark' : 'Light') +
        ' mode pehle se hi default hai, isliye kuch badalna nahi pada.');
    } else if (!changes.length) {
      changes.push('__theme_no_file__');
    }
  }

  /* --- CSS variable wale tweaks --- */
  if (css !== null) {
    const rules = [
      { keywords: ['header', 'navbar', 'nav bar', 'top bar'],
        label: 'Header',
        apply(dir) {
          const f = dir === 'big' ? 1.4 : 1 / 1.4;
          const r1 = scaleVar(css, 'header-pad', f, 16, 6, 64, 'px');
          if (r1) css = r1.css;
          const r2 = scaleVar(css, 'header-font', dir === 'big' ? 1.15 : 1 / 1.15, 20, 13, 40, 'px');
          if (r2) css = r2.css;
          if (r1 || r2) {
            changes.push('Header ' + (dir === 'big' ? 'bada' : 'chhota') + ' kar diya' +
              (r1 ? ' (padding ' + r1.from + 'px → ' + r1.to + 'px' : '') +
              (r2 ? ', naam ka font ' + r2.from + 'px → ' + r2.to + 'px' : '') +
              (r1 || r2 ? ')' : '') + '.');
            return true;
          }
          return false;
        } },
      { keywords: ['sidebar', 'side bar', 'side menu', 'left menu'],
        label: 'Sidebar',
        apply(dir) {
          const r = scaleVar(css, 'sidebar-w', dir === 'big' ? 1.18 : 1 / 1.18, 260, 170, 400, 'px');
          return applyCss(r, r && 'Sidebar ' + (dir === 'big' ? 'chauda' : 'sankra') +
            ' kar diya (' + r.from + 'px → ' + r.to + 'px). Dashboard layout me dikhega.');
        } },
      { keywords: ['hero', 'banner', 'heading', 'title', 'h1'],
        label: 'Hero',
        apply(dir) {
          const f = dir === 'big' ? 1.3 : 1 / 1.3;
          const r1 = scaleVar(css, 'hero-pad', f, 88, 32, 200, 'px');
          if (r1) css = r1.css;
          const r2 = scaleVar(css, 'hero-font', dir === 'big' ? 1.18 : 1 / 1.18, 52, 28, 96, 'px');
          if (r2) css = r2.css;
          if (r1 || r2) {
            changes.push('Hero section ' + (dir === 'big' ? 'bada' : 'chhota') + ' kar diya' +
              (r2 ? ' (heading ' + r2.from + 'px → ' + r2.to + 'px)' : '') + '.');
            return true;
          }
          return false;
        } },
      { keywords: ['button', 'btn'],
        label: 'Button',
        apply(dir) {
          const r = scaleVar(css, 'btn-scale', dir === 'big' ? 1.25 : 1 / 1.25, 1, 0.7, 1.8, '');
          return applyCss(r, r && 'Button ' + (dir === 'big' ? 'bade' : 'chhote') +
            ' kar diye (scale ' + r.from + ' → ' + r.to + ').');
        } },
      { keywords: ['font', 'text size', 'akshar', 'likhai'],
        label: 'Font',
        apply(dir) {
          const r = scaleVar(css, 'font-scale', dir === 'big' ? 1.12 : 1 / 1.12, 1, 0.8, 1.45, '');
          return applyCss(r, r && 'Font ' + (dir === 'big' ? 'bada' : 'chhota') +
            ' kar diya (scale ' + r.from + ' → ' + r.to + '). Poori site ka text badlega.');
        } },
      { keywords: ['rounded', 'round', 'corner', 'corners', 'gol', 'kinare'],
        label: 'Rounded corners',
        apply(dir) {
          const r = scaleVar(css, 'radius', dir === 'big' ? 1.5 : 1 / 1.5, 16, 0, 44, 'px');
          return applyCss(r, r && 'Corners ' + (dir === 'big' ? 'zyada gol (rounded)' : 'kam gol') +
            ' kar diye (radius ' + r.from + 'px → ' + r.to + 'px).');
        } },
      { keywords: ['spacing', 'space', 'gap', 'jagah', 'faasla', 'fasla'],
        label: 'Spacing',
        apply(dir) {
          const r = scaleVar(css, 'space-scale', dir === 'big' ? 1.25 : 1 / 1.25, 1, 0.6, 1.9, '');
          return applyCss(r, r && 'Spacing ' + (dir === 'big' ? 'zyada' : 'kam') +
            ' kar di (scale ' + r.from + ' → ' + r.to + '). Sections aur cards ke beech jagah badlegi.');
        } },
      { keywords: ['shadow', 'parchhai', 'parchayi'],
        label: 'Shadow',
        apply(dir) {
          const r = scaleVar(css, 'shadow-blur', dir === 'big' ? 1.6 : 1 / 1.6, 24, 0, 72, 'px');
          return applyCss(r, r && 'Shadow ' + (dir === 'big' ? 'zyada gehri' : 'halki') +
            ' kar di (blur ' + r.from + 'px → ' + r.to + 'px).');
        } },
    ];

    for (const rule of rules) {
      const hit = findKeyword(text, rule.keywords);
      if (!hit) continue;
      // "header font bada" me font wala rule alag se na chale — header rule font bhi sambhalta hai.
      // Lekin "header bada karo, font chhota" me dono chalne chahiye, isliye sirf turant pehle wala shabd dekho.
      if (rule.label === 'Font' &&
          /\b(header|navbar|hero|heading)\s+$/.test(text.slice(Math.max(0, hit.index - 12), hit.index))) {
        continue;
      }
      const dir = directionNear(text, hit.index, hit.length);
      if (!rule.apply(dir)) {
        understood.push(rule.label + ' pehle se hi ' +
          (dir === 'big' ? 'sabse bada/zyada' : 'sabse chhota/kam') +
          ' hai, isse aage badlav nahi ho paya.');
      }
    }
  }

  if (cssPath && css !== work.get(cssPath)) {
    work.set(cssPath, css);
    changed.set(cssPath, css);
  }

  const realChanges = changes.filter((c) => c !== '__theme_no_file__').concat(understood);

  if (!changed.size && understood.length && !changes.includes('__theme_no_file__')) {
    // Instruction samajh aayi, bas value pehle se wahi thi.
    return { files: [], changes: understood, explanation: understood.join(' ') };
  }

  if (!changed.size) {
    let explanation;
    if (changes.includes('__theme_no_file__')) {
      explanation = 'Dark/light default badalne ke liye index.html (ya src/App.jsx) file bhi chahiye thi, ' +
        'jo mili nahi. Poori files bhej kar dobara try karo.';
    } else if (css === null && !themeTarget) {
      explanation = 'CSS file (style.css ya src/index.css) nahi mili, isliye design tweak nahi ho paya. ' +
        'Poori generated files bhej kar dobara try karo.';
    } else {
      explanation = 'Ye instruction heuristic edits me samajh nahi aayi: "' + instruction + '". ' +
        'Main abhi sirf tay-shuda tweaks kar sakta hoon (rang, size, spacing, theme). ' +
        'Bade redesign ya naye section ke liye local model (Ollama) ki madad lagegi. ' + ITERATE_EXAMPLES;
    }
    return { files: [], changes: [], explanation };
  }

  return {
    files: input.filter((f) => changed.has(f.path))
      .map((f) => ({ path: f.path, content: changed.get(f.path) })),
    changes: realChanges,
    explanation: realChanges.length
      ? 'Ho gaya! ' + realChanges.length + ' badlav kiye: ' + realChanges.join(' ')
      : 'Ho gaya — files update kar di hain.',
  };
}

module.exports = { PRESETS, generateDesign, iterateDesign };
