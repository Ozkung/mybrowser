// รายการอุปกรณ์สำหรับจำลองขนาดหน้าจอ (CSS pixels)
export const DEVICES = [
  { id: 'responsive', name: 'Responsive (กำหนดเอง)', w: 1280, h: 800, type: 'custom' },
  { id: 'iphone-se', name: 'iPhone SE', w: 375, h: 667, type: 'phone' },
  { id: 'iphone-15', name: 'iPhone 15 / 15 Pro', w: 393, h: 852, type: 'phone' },
  { id: 'iphone-15-pm', name: 'iPhone 15 Pro Max', w: 430, h: 932, type: 'phone' },
  { id: 'pixel-8', name: 'Google Pixel 8', w: 412, h: 915, type: 'phone' },
  { id: 'galaxy-s23', name: 'Samsung Galaxy S23', w: 360, h: 780, type: 'phone' },
  { id: 'ipad-mini', name: 'iPad Mini', w: 768, h: 1024, type: 'tablet' },
  { id: 'ipad-air', name: 'iPad Air', w: 820, h: 1180, type: 'tablet' },
  { id: 'ipad-pro', name: 'iPad Pro 12.9"', w: 1024, h: 1366, type: 'tablet' },
  { id: 'laptop', name: 'Laptop', w: 1366, h: 768, type: 'desktop' },
  { id: 'desktop', name: 'Desktop Full HD', w: 1920, h: 1080, type: 'desktop' },
];

// ชุดอุปกรณ์ที่แสดงพร้อมกันในโหมด "หลายจอ"
export const MULTI_SET = ['iphone-se', 'pixel-8', 'ipad-mini', 'laptop'];

export const byId = (id) => DEVICES.find((d) => d.id === id) || DEVICES[0];
