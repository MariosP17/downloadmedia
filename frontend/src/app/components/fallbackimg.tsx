import { useState, useEffect } from "react";

interface FallbackImageProps {
  src: string;
  alt: string;
  fallback?: string;
  className?: string;
  onClick?: (event: React.MouseEvent<HTMLImageElement, MouseEvent>) => void;
  [key: string]: any;
}

const baseUrl = process.env.NEXT_PUBLIC_BASE_PATH || "";
export default function FallbackImage({
  src,
  alt,
  fallback = `${baseUrl}/no-poster-16-9.jpg`,
  className,
  onClick,
  ...props
}: FallbackImageProps) {
  const [imgSrc, setImgSrc] = useState(src);
  
  useEffect(() => {
    // Client-side verification loop:
    // If a link updates after mounting, verify it natively
    if (src && src !== fallback) {
      const img = new Image();
      img.src = src;
      img.onload = () => setImgSrc(src);
      img.onerror = () => setImgSrc(fallback);
    } else {
      setImgSrc(src);
    }
  }, [src, fallback]);

  return (
    <img
      {...props}
      src={imgSrc || fallback}
      alt={alt}
      className={className}
      onError={() => {
        // React-layer backup listener
        if (imgSrc !== fallback) {
          setImgSrc(fallback);
        }
      }}
      onClick={onClick}
    />
  );
}