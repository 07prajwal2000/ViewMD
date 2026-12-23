import React, { useEffect, useRef } from 'react';

/**
 * Wrapper around `<source>` that reloads its parent `<video>` or `<audio>` element
 * when a relative media path resolves asynchronously to a `blob:` URL.
 */
export const ResolvedSource: React.FC<React.SourceHTMLAttributes<HTMLSourceElement>> = ({
  src,
  ...props
}) => {
  const ref = useRef<HTMLSourceElement>(null);

  useEffect(() => {
    const parent = ref.current?.parentElement;
    if (src && parent instanceof HTMLMediaElement) {
      parent.load();
    }
  }, [src]);

  return <source ref={ref} {...props} src={src} />;
};
