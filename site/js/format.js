// Opmaak: Nederlandse datums (Europe/Amsterdam) en leeftijden. Een onbekende datum blijft "onbekend" (geen gok).
const TZ = 'Europe/Amsterdam';
const dateFmt = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ });
const dateTimeFmt = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ });

export const formatDate = (iso) => { const t = Date.parse(iso ?? ''); return Number.isNaN(t) ? 'onbekend' : dateFmt.format(t); };
export const formatDateTime = (iso) => { const t = Date.parse(iso ?? ''); return Number.isNaN(t) ? 'onbekend' : dateTimeFmt.format(t); };

export function age(iso, now = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (Number.isNaN(t)) return 'onbekend';
  const mins = Math.max(0, Math.round((now - t) / 60000));
  if (mins < 60) return `${mins} min geleden`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} uur geleden`;
  const days = Math.round(hours / 24);
  return days < 60 ? `${days} dagen geleden` : `${Math.round(days / 30)} maanden geleden`;
}

export const KIND_LABELS = { project: 'Project', release: 'Nieuwe versie', model: 'Model', paper: 'Publicatie', article: 'Artikel', discussion: 'Discussie', eigen: 'Eigen idee' };
export const num = (n) => Number(n).toLocaleString('nl-NL');
