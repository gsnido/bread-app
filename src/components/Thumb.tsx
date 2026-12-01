import BlobImage from './BlobImage.tsx';

/** Small square image from a Blob, or an empty placeholder. */
export default function Thumb({ blob, alt = '', size = 56 }: { blob?: Blob; alt?: string; size?: number }) {
  return blob ? (
    <BlobImage className="thumb" blob={blob} alt={alt} width={size} height={size} />
  ) : (
    <span className="thumb placeholder" style={{ width: size, height: size }} aria-hidden="true" />
  );
}
