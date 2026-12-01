import { useEffect, useRef, type ImgHTMLAttributes } from 'react';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & { blob: Blob };

/**
 * <img> that shows a Blob from the database. It creates a temporary
 * object URL and frees it when the image changes or disappears.
 */
export default function BlobImage({ blob, alt = '', ...rest }: Props) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    if (ref.current) ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return <img ref={ref} alt={alt} {...rest} />;
}
