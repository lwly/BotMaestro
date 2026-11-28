import { useEffect, useState } from "react";
import QRCode from "qrcode";

type Props = {
  value: string;
  size?: number;
};

/** 设置页配对二维码：用 qrcode 生成 dataURL（零原生依赖）。 */
export function QrCode({ value, size = 180 }: Props) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    QRCode.toDataURL(value, { width: size * 2, margin: 1 })
      .then((url) => {
        if (alive) setDataUrl(url);
      })
      .catch(() => {
        if (alive) {
          setDataUrl(null);
          setFailed(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [value, size]);

  if (failed) {
    return (
      <div className="qr-placeholder" style={{ width: size, height: size }}>
        二维码生成失败，请手动输入配对码
      </div>
    );
  }
  if (!dataUrl) {
    return (
      <div className="qr-placeholder" style={{ width: size, height: size }}>
        二维码生成中…
      </div>
    );
  }
  return (
    <img
      src={dataUrl}
      width={size}
      height={size}
      alt="配对二维码"
      className="qr-image"
    />
  );
}
