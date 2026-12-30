export interface Product {
  id: string;
  name: string;
  price: number;
  barcode: string;
  sifra?: string;
  category: string;
  icon: string;
  stock: number;
}

export const categories = [
  { id: "all", name: "Све", icon: "🏪" },
  { id: "pice", name: "Пиће", icon: "🥤" },
  { id: "hrana", name: "Храна", icon: "🍕" },
  { id: "mlecni", name: "Млечни", icon: "🧀" },
  { id: "peciva", name: "Пецива", icon: "🥐" },
  { id: "slatkisi", name: "Слаткиши", icon: "🍫" },
  { id: "higijena", name: "Хигијена", icon: "🧴" },
  { id: "ostalo", name: "Остало", icon: "📦" },
];

export const products: Product[] = [
  { id: "1", name: "Кока-Кола 0.5л", price: 150, barcode: "5449000000996", category: "pice", icon: "🥤", stock: 48 },
  { id: "2", name: "Фанта 0.5л", price: 140, barcode: "5449000000997", category: "pice", icon: "🍊", stock: 36 },
  { id: "3", name: "Књаз Милош 1.5л", price: 80, barcode: "8600101010101", category: "pice", icon: "💧", stock: 60 },
  { id: "4", name: "Јелен пиво 0.5л", price: 120, barcode: "8600101020202", category: "pice", icon: "🍺", stock: 24 },
  { id: "5", name: "Кафа Гранд 200г", price: 450, barcode: "8600101030303", category: "pice", icon: "☕", stock: 20 },
  { id: "6", name: "Пица Маргарита", price: 550, barcode: "8600201010101", category: "hrana", icon: "🍕", stock: 12 },
  { id: "7", name: "Чевапи 10ком", price: 480, barcode: "8600201020202", category: "hrana", icon: "🥩", stock: 15 },
  { id: "8", name: "Плескавица", price: 350, barcode: "8600201030303", category: "hrana", icon: "🍔", stock: 18 },
  { id: "9", name: "Сендвич шунка", price: 280, barcode: "8600201040404", category: "hrana", icon: "🥪", stock: 10 },
  { id: "10", name: "Јогурт 1л", price: 130, barcode: "8600301010101", category: "mlecni", icon: "🥛", stock: 25 },
  { id: "11", name: "Млеко 1л", price: 120, barcode: "8600301020202", category: "mlecni", icon: "🥛", stock: 40 },
  { id: "12", name: "Сир Шарпланинац", price: 350, barcode: "8600301030303", category: "mlecni", icon: "🧀", stock: 8 },
  { id: "13", name: "Кајмак 200г", price: 280, barcode: "8600301040404", category: "mlecni", icon: "🫕", stock: 12 },
  { id: "14", name: "Кроасан чоко", price: 120, barcode: "8600401010101", category: "peciva", icon: "🥐", stock: 30 },
  { id: "15", name: "Бурек са месом", price: 200, barcode: "8600401020202", category: "peciva", icon: "🥧", stock: 20 },
  { id: "16", name: "Кифла", price: 40, barcode: "8600401030303", category: "peciva", icon: "🥖", stock: 50 },
  { id: "17", name: "Милка 100г", price: 220, barcode: "7622300000001", category: "slatkisi", icon: "🍫", stock: 35 },
  { id: "18", name: "Плазма 300г", price: 180, barcode: "8600501010101", category: "slatkisi", icon: "🍪", stock: 28 },
  { id: "19", name: "Жвака Orbit", price: 80, barcode: "5000159000001", category: "slatkisi", icon: "🫧", stock: 45 },
  { id: "20", name: "Шампон 400мл", price: 450, barcode: "8600601010101", category: "higijena", icon: "🧴", stock: 15 },
  { id: "21", name: "Паста за зубе", price: 280, barcode: "8600601020202", category: "higijena", icon: "🪥", stock: 20 },
  { id: "22", name: "Кесе за смеће", price: 150, barcode: "8600701010101", category: "ostalo", icon: "🗑️", stock: 30 },
  { id: "23", name: "Батерије АА 4ком", price: 350, barcode: "8600701020202", category: "ostalo", icon: "🔋", stock: 18 },
  { id: "24", name: "Упаљач", price: 60, barcode: "8600701030303", category: "ostalo", icon: "🔥", stock: 100 },
];
