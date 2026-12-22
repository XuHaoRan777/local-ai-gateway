import React, { useEffect, useState } from 'react';
import { isolated, studioFetch } from '../../api/access';

export async function assetBlob(src: string, signal?: AbortSignal) {
  const res = await studioFetch(src, { signal });
  if (!res.ok) throw new Error('图片加载失败');
  return res.blob();
}

export function StudioAsset({
  src,
  ...props
}: React.ComponentPropsWithRef<'img'> & { src: string }) {
  const [image, setImage] = useState<{ src: string; url: string }>();
  useEffect(() => {
    if (!isolated()) return;
    const controller = new AbortController();
    let url = '';
    assetBlob(src, controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setImage({ src, url });
      },
      () => {
        if (!controller.signal.aborted) setImage({ src, url: 'data:,' });
      },
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [src]);
  return <img {...props} src={!isolated() ? src : image?.src === src ? image.url : undefined} />;
}

export function StudioDownload({ href, ...props }: React.ComponentProps<'a'> & { href: string }) {
  if (!isolated()) return <a href={href} {...props} />;
  return (
    <a
      {...props}
      href="#"
      onClick={async (e) => {
        e.preventDefault();
        try {
          const blob = await assetBlob(href);
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = href.split('/')[3] + '.' + blob.type.split('/')[1];
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        } catch {
          alert('下载失败，请核对访问状态和原图。');
        }
      }}
    />
  );
}
