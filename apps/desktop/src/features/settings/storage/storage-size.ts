export function formatStorageSize(bytes: number, locale?: string): string {
  if (bytes < 1024 ** 2) return `${formatQuantity(bytes / 1024, 1, locale)} KiB`;
  if (bytes < 1024 ** 3) return `${formatQuantity(bytes / 1024 ** 2, 1, locale)} MiB`;
  return `${formatQuantity(bytes / 1024 ** 3, 2, locale)} GiB`;
}

function formatQuantity(value: number, fractionDigits: number, locale?: string): string {
  return value.toLocaleString(locale, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}
