// The 64 districts of Bangladesh: [key, Bengali name, latitude, longitude of the district town].
// Used only to turn Cloudflare's approximate IP location into a district NAME.
// The IP address itself and the coordinates are never stored.
export const DISTRICTS = [
  ["Dhaka", "ঢাকা", 23.8103, 90.4125], ["Gazipur", "গাজীপুর", 24.0023, 90.4264], ["Narayanganj", "নারায়ণগঞ্জ", 23.6238, 90.5],
  ["Narsingdi", "নরসিংদী", 23.9322, 90.7154], ["Manikganj", "মানিকগঞ্জ", 23.8617, 90.0003], ["Munshiganj", "মুন্সীগঞ্জ", 23.5422, 90.5305],
  ["Tangail", "টাঙ্গাইল", 24.2513, 89.9167], ["Kishoreganj", "কিশোরগঞ্জ", 24.4449, 90.7766], ["Faridpur", "ফরিদপুর", 23.607, 89.8429],
  ["Rajbari", "রাজবাড়ী", 23.7574, 89.6445], ["Madaripur", "মাদারীপুর", 23.1641, 90.1897], ["Shariatpur", "শরীয়তপুর", 23.2423, 90.4348],
  ["Gopalganj", "গোপালগঞ্জ", 23.0051, 89.8266],
  ["Mymensingh", "ময়মনসিংহ", 24.7471, 90.4203], ["Jamalpur", "জামালপুর", 24.9375, 89.9372], ["Sherpur", "শেরপুর", 25.0205, 90.0153],
  ["Netrokona", "নেত্রকোনা", 24.8709, 90.7279],
  ["Chattogram", "চট্টগ্রাম", 22.3569, 91.7832], ["Cox's Bazar", "কক্সবাজার", 21.4272, 92.0058], ["Cumilla", "কুমিল্লা", 23.4607, 91.1809],
  ["Feni", "ফেনী", 23.0159, 91.3976], ["Brahmanbaria", "ব্রাহ্মণবাড়িয়া", 23.9571, 91.1119], ["Noakhali", "নোয়াখালী", 22.8696, 91.0995],
  ["Lakshmipur", "লক্ষ্মীপুর", 22.9447, 90.8282], ["Chandpur", "চাঁদপুর", 23.2333, 90.6713], ["Rangamati", "রাঙ্গামাটি", 22.6574, 92.1733],
  ["Khagrachhari", "খাগড়াছড়ি", 23.1193, 91.9847], ["Bandarban", "বান্দরবান", 22.1953, 92.2184],
  ["Sylhet", "সিলেট", 24.8949, 91.8687], ["Moulvibazar", "মৌলভীবাজার", 24.4829, 91.7774], ["Habiganj", "হবিগঞ্জ", 24.3745, 91.4155],
  ["Sunamganj", "সুনামগঞ্জ", 25.0658, 91.395],
  ["Rajshahi", "রাজশাহী", 24.3745, 88.6042], ["Natore", "নাটোর", 24.4206, 89.0003], ["Naogaon", "নওগাঁ", 24.8133, 88.9436],
  ["Chapainawabganj", "চাঁপাইনবাবগঞ্জ", 24.5965, 88.2776], ["Pabna", "পাবনা", 24.0064, 89.2372], ["Sirajganj", "সিরাজগঞ্জ", 24.4534, 89.7007],
  ["Bogura", "বগুড়া", 24.8465, 89.3773], ["Joypurhat", "জয়পুরহাট", 25.0968, 89.0227],
  ["Rangpur", "রংপুর", 25.7439, 89.2752], ["Dinajpur", "দিনাজপুর", 25.6217, 88.6355], ["Thakurgaon", "ঠাকুরগাঁও", 26.0337, 88.4617],
  ["Panchagarh", "পঞ্চগড়", 26.3411, 88.5542], ["Nilphamari", "নীলফামারী", 25.9318, 88.856], ["Lalmonirhat", "লালমনিরহাট", 25.9165, 89.4532],
  ["Kurigram", "কুড়িগ্রাম", 25.8054, 89.6362], ["Gaibandha", "গাইবান্ধা", 25.3288, 89.528],
  ["Khulna", "খুলনা", 22.8456, 89.5403], ["Jashore", "যশোর", 23.1664, 89.2081], ["Satkhira", "সাতক্ষীরা", 22.7185, 89.0705],
  ["Bagerhat", "বাগেরহাট", 22.6516, 89.7859], ["Jhenaidah", "ঝিনাইদহ", 23.5448, 89.1539], ["Magura", "মাগুরা", 23.4873, 89.4199],
  ["Narail", "নড়াইল", 23.1725, 89.5127], ["Kushtia", "কুষ্টিয়া", 23.9013, 89.1205], ["Chuadanga", "চুয়াডাঙ্গা", 23.6402, 88.8418],
  ["Meherpur", "মেহেরপুর", 23.7622, 88.6318],
  ["Barishal", "বরিশাল", 22.701, 90.3535], ["Bhola", "ভোলা", 22.6859, 90.6482], ["Patuakhali", "পটুয়াখালী", 22.3596, 90.3299],
  ["Pirojpur", "পিরোজপুর", 22.5841, 89.972], ["Jhalokathi", "ঝালকাঠি", 22.6406, 90.1987], ["Barguna", "বরগুনা", 22.15, 90.1266],
];

// Other spellings and well-known towns that Cloudflare may report as the "city".
const ALIASES = {
  chittagong: "Chattogram", comilla: "Cumilla", bogra: "Bogura", jessore: "Jashore", barisal: "Barishal",
  coxsbazar: "Cox's Bazar", coxbazar: "Cox's Bazar", netrakona: "Netrokona", netrokona: "Netrokona",
  chapainawabganj: "Chapainawabganj", nawabganjsadar: "Chapainawabganj", brahmanbariya: "Brahmanbaria",
  jhalakati: "Jhalokathi", jhalokati: "Jhalokathi", jhalakathi: "Jhalokathi", maulvibazar: "Moulvibazar", moulvibazar: "Moulvibazar",
  maulavibazar: "Moulvibazar", hobiganj: "Habiganj", laxmipur: "Lakshmipur", lakshmipur: "Lakshmipur", khagrachari: "Khagrachhari",
  narshingdi: "Narsingdi", kishorganj: "Kishoreganj", jhenida: "Jhenaidah", jhenaidaha: "Jhenaidah", jaipurhat: "Joypurhat",
  munshigonj: "Munshiganj", narayangonj: "Narayanganj", sirajgonj: "Sirajganj", mymensing: "Mymensingh", shariyatpur: "Shariatpur",
  savar: "Dhaka", keraniganj: "Dhaka", tongi: "Gazipur", tungi: "Gazipur", saidpur: "Nilphamari", bhairab: "Kishoreganj",
  bhairabbazar: "Kishoreganj", sreemangal: "Moulvibazar", ishwardi: "Pabna", ishurdi: "Pabna", teknaf: "Cox's Bazar",
  mongla: "Bagerhat", bheramara: "Kushtia", paltan: "Dhaka", uttara: "Dhaka", mirpur: "Dhaka",
};
const norm = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");
const BY_NAME = new Map(DISTRICTS.map((d) => [norm(d[0]), d[0]]));
export const DISTRICT_BN = Object.fromEntries([...DISTRICTS.map((d) => [d[0], d[1]]), ["unknown", "অজানা"], ["abroad", "বাংলাদেশের বাইরে"]]);

// Input: Cloudflare's request.cf object. Output: { district, country } — names only.
export function districtFromCf(cf) {
  const country = /^[A-Z]{2}$/.test(String(cf?.country || "")) ? String(cf.country) : "";
  if (!country) return { district: "unknown", country: "" };
  if (country !== "BD") return { district: "abroad", country };
  const city = norm(cf.city);
  if (city) {
    const named = BY_NAME.get(city) || ALIASES[city];
    if (named) return { district: named, country };
  }
  const lat = Number.parseFloat(cf.latitude);
  const lon = Number.parseFloat(cf.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= 20.5 && lat <= 26.7 && lon >= 88 && lon <= 92.8) {
    let best = null;
    let bestDistance = Infinity;
    const cosLat = Math.cos((lat * Math.PI) / 180);
    for (const [name, , dLat, dLon] of DISTRICTS) {
      const dy = lat - dLat;
      const dx = (lon - dLon) * cosLat;
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) { bestDistance = distance; best = name; }
    }
    if (best) return { district: best, country };
  }
  return { district: "unknown", country };
}
