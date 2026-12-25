import type { IndianCityOption } from '../types/wallet.ts';

export const INDIAN_CITIES: IndianCityOption[] = [
  { city: 'Mumbai', state: 'Maharashtra', regionLabel: 'Mumbai MMR', lat: 19.076, lng: 72.8777, popular: true },
  { city: 'New Delhi', state: 'Delhi', regionLabel: 'Delhi NCR', lat: 28.6139, lng: 77.209, popular: true },
  { city: 'Bengaluru', state: 'Karnataka', regionLabel: 'South Karnataka', lat: 12.9716, lng: 77.5946, popular: true },
  { city: 'Hyderabad', state: 'Telangana', regionLabel: 'Telangana Metro', lat: 17.385, lng: 78.4867, popular: true },
  { city: 'Chennai', state: 'Tamil Nadu', regionLabel: 'North Tamil Nadu', lat: 13.0827, lng: 80.2707, popular: true },
  { city: 'Kolkata', state: 'West Bengal', regionLabel: 'Kolkata Metro', lat: 22.5726, lng: 88.3639, popular: true },
  { city: 'Pune', state: 'Maharashtra', regionLabel: 'Western Maharashtra', lat: 18.5204, lng: 73.8567, popular: true },
  { city: 'Ahmedabad', state: 'Gujarat', regionLabel: 'Central Gujarat', lat: 23.0225, lng: 72.5714, popular: true },
  { city: 'Jaipur', state: 'Rajasthan', regionLabel: 'Eastern Rajasthan', lat: 26.9124, lng: 75.7873, popular: true },
  { city: 'Lucknow', state: 'Uttar Pradesh', regionLabel: 'Awadh Region', lat: 26.8467, lng: 80.9462, popular: true },
  { city: 'Noida', state: 'Uttar Pradesh', regionLabel: 'Delhi NCR', lat: 28.5355, lng: 77.391 },
  { city: 'Gurugram', state: 'Haryana', regionLabel: 'Delhi NCR', lat: 28.4595, lng: 77.0266 },
  { city: 'Ghaziabad', state: 'Uttar Pradesh', regionLabel: 'Delhi NCR', lat: 28.6692, lng: 77.4538 },
  { city: 'Faridabad', state: 'Haryana', regionLabel: 'Delhi NCR', lat: 28.4089, lng: 77.3178 },
  { city: 'Thane', state: 'Maharashtra', regionLabel: 'Mumbai MMR', lat: 19.2183, lng: 72.9781 },
  { city: 'Navi Mumbai', state: 'Maharashtra', regionLabel: 'Mumbai MMR', lat: 19.033, lng: 73.0297 },
  { city: 'Nagpur', state: 'Maharashtra', regionLabel: 'Vidarbha', lat: 21.1458, lng: 79.0882 },
  { city: 'Nashik', state: 'Maharashtra', regionLabel: 'North Maharashtra', lat: 19.9975, lng: 73.7898 },
  { city: 'Surat', state: 'Gujarat', regionLabel: 'South Gujarat', lat: 21.1702, lng: 72.8311 },
  { city: 'Vadodara', state: 'Gujarat', regionLabel: 'Central Gujarat', lat: 22.3072, lng: 73.1812 },
  { city: 'Rajkot', state: 'Gujarat', regionLabel: 'Saurashtra', lat: 22.3039, lng: 70.8022 },
  { city: 'Kanpur', state: 'Uttar Pradesh', regionLabel: 'Central UP', lat: 26.4499, lng: 80.3319 },
  { city: 'Varanasi', state: 'Uttar Pradesh', regionLabel: 'Purvanchal', lat: 25.3176, lng: 82.9739 },
  { city: 'Agra', state: 'Uttar Pradesh', regionLabel: 'Braj Region', lat: 27.1767, lng: 78.0081 },
  { city: 'Indore', state: 'Madhya Pradesh', regionLabel: 'Malwa Region', lat: 22.7196, lng: 75.8577 },
  { city: 'Bhopal', state: 'Madhya Pradesh', regionLabel: 'Central MP', lat: 23.2599, lng: 77.4126 },
  { city: 'Chandigarh', state: 'Chandigarh', regionLabel: 'Tricity', lat: 30.7333, lng: 76.7794 },
  { city: 'Ludhiana', state: 'Punjab', regionLabel: 'Central Punjab', lat: 30.901, lng: 75.8573 },
  { city: 'Kochi', state: 'Kerala', regionLabel: 'Central Kerala', lat: 9.9312, lng: 76.2673 },
  { city: 'Thiruvananthapuram', state: 'Kerala', regionLabel: 'South Kerala', lat: 8.5241, lng: 76.9366 },
  { city: 'Coimbatore', state: 'Tamil Nadu', regionLabel: 'West Tamil Nadu', lat: 11.0168, lng: 76.9558 },
  { city: 'Mysuru', state: 'Karnataka', regionLabel: 'South Karnataka', lat: 12.2958, lng: 76.6394 },
  { city: 'Visakhapatnam', state: 'Andhra Pradesh', regionLabel: 'Coastal Andhra', lat: 17.6868, lng: 83.2185 },
  { city: 'Patna', state: 'Bihar', regionLabel: 'Magadh', lat: 25.5941, lng: 85.1376 },
  { city: 'Bhubaneswar', state: 'Odisha', regionLabel: 'Coastal Odisha', lat: 20.2961, lng: 85.8245 },
  { city: 'Guwahati', state: 'Assam', regionLabel: 'Northeast India', lat: 26.1445, lng: 91.7362 },
  { city: 'Ranchi', state: 'Jharkhand', regionLabel: 'Chotanagpur', lat: 23.3441, lng: 85.3096 },
  { city: 'Dehradun', state: 'Uttarakhand', regionLabel: 'Garhwal', lat: 30.3165, lng: 78.0322 },
  { city: 'Raipur', state: 'Chhattisgarh', regionLabel: 'Central CG', lat: 21.2514, lng: 81.6296 },
  { city: 'Goa (Panaji)', state: 'Goa', regionLabel: 'Konkan Coast', lat: 15.4909, lng: 73.8278 },
];

export const INDIAN_STATES: string[] = Array.from(
  new Set([
    ...INDIAN_CITIES.map((c) => c.state),
    'Arunachal Pradesh',
    'Himachal Pradesh',
    'Jammu and Kashmir',
    'Manipur',
    'Meghalaya',
    'Mizoram',
    'Nagaland',
    'Puducherry',
    'Sikkim',
    'Tripura',
  ])
).sort((a, b) => a.localeCompare(b));

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusKm * c;
}

export function findNearestIndianCity(
  lat: number,
  lng: number
): { option: IndianCityOption; distanceKm: number } {
  let closest = INDIAN_CITIES[0];
  let minDistance = haversineKm(lat, lng, closest.lat, closest.lng);

  for (let i = 1; i < INDIAN_CITIES.length; i += 1) {
    const candidate = INDIAN_CITIES[i];
    const dist = haversineKm(lat, lng, candidate.lat, candidate.lng);
    if (dist < minDistance) {
      closest = candidate;
      minDistance = dist;
    }
  }

  return { option: closest, distanceKm: Math.round(minDistance) };
}
