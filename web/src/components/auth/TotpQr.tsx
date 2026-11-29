import { QRCodeSVG } from 'qrcode.react';

export function totpUri(email: string, secret: string): string {
  const label = encodeURIComponent(`TaskForge:${email}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=TaskForge&algorithm=SHA1&digits=6&period=30`;
}

export function TotpQr({ value }: { value: string }) {
  return (
    <div className="mb-3 flex justify-center rounded-lg bg-white p-3">
      <QRCodeSVG value={value} size={168} />
    </div>
  );
}
