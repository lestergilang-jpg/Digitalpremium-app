export function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const months = Math.floor(days / 30);

  if (months > 0) return `${months} BULAN`;
  if (days > 0) return `${days} HARI`;
  if (hours > 0) return `${hours} JAM`;
  return `${minutes} MENIT`;
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
  }).format(amount).replace('IDR', 'Rp');
}

export function formatCompactSoldCount(count: number): string {
  const safe = Math.max(0, Math.floor(Number(count || 0)));
  if (safe >= 10000) {
    return `${Math.floor(safe / 1000)}rb+`;
  }
  if (safe >= 1000) {
    const k = Math.floor(safe / 100) / 10;
    return `${Number.isInteger(k) ? k : String(k).replace('.', ',')}rb+`;
  }
  return safe.toLocaleString('id-ID');
}
