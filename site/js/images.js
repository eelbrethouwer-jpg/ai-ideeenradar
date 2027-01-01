// Verkleint een gekozen afbeelding in de browser tot een JPEG als data-adres, zodat ze in de lokale opslag past.
// Opnieuw tekenen op een canvas laat ook de metadata van de foto (zoals de locatie) achter. Er wordt niets verstuurd.
import { MAX_IMAGE_CHARS } from './store.js';

const STEPS = [[1280, 0.8], [1280, 0.65], [960, 0.65], [720, 0.6], [480, 0.55]];

/** Geeft het data-adres, of '' als het bestand geen leesbare afbeelding is of niet klein genoeg te krijgen is. */
export async function shrinkImage(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { return ''; }
  try {
    for (const [side, quality] of STEPS) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);  // JPEG kent geen doorzichtigheid
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.length <= MAX_IMAGE_CHARS) return url;
    }
    return '';
  } catch { return ''; } finally { bitmap.close(); }
}
