import React, { useEffect, useRef, useState } from 'react';
import { kindOf } from '@gateway/contracts/catalog';
import { Navigation, type Page } from './layouts/Navigation';
import { useWorkspace } from './hooks/useWorkspace';
import { Settings } from './features/settings/Settings';
import { Billing } from './features/billing/Billing';
import { Studio } from './features/modalities/Studio';
import { ImageWorkspace } from './features/images/ImageWorkspace';
import { useImageEditor } from './features/images/useImageEditor';
import { Gallery } from './features/images/Gallery';

export function App() {
  const [page, go] = useState<Page>('image');
  const [trial, setTrial] = useState<Record<string, string>>({});
  const [seed, setSeed] = useState<{ text: string }>();
  const [toast, setToast] = useState('');
  const timer = useRef(0);
  useEffect(() => setToast(''), [page]);
  function notify(s: string) {
    setToast(s);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(''), 3600);
  }
  const workspace = useWorkspace();
  const setup = () => go('settings');
  const openImage = () => go('image');
  const editor = useImageEditor(workspace, page === 'image', notify, setup);
  return (
    <div className="app">
      <Navigation page={page} go={go} offline={workspace.offline} />
      {/* 切换页面时保留对话、录音和图像草稿。 */}
      {(['text', 'speech', 'realtime'] as const).map((mode) => (
        <Studio
          key={mode}
          mode={mode}
          active={page === mode}
          setup={setup}
          catalog={workspace.configs.catalog}
          preferred={trial[mode]}
          notify={notify}
          sendImage={(s) => {
            if (editor.acceptPrompt(s)) openImage();
          }}
          seed={seed}
          speak={(text) => {
            if (text.length > 4000) return notify('文本超过 4000 字，请分段合成');
            setSeed({ text });
            go('speech');
          }}
        />
      ))}
      {page === 'billing' && <Billing setup={setup} />}
      {page === 'settings' && (
        <Settings
          refresh={workspace.refresh}
          notify={notify}
          tryModel={(m) => {
            const kind = kindOf(m);
            setTrial((t) => ({ ...t, [kind]: m.alias }));
            go(kind);
          }}
        />
      )}
      <Gallery workspace={workspace} active={page === 'gallery'} openImage={openImage} />
      <ImageWorkspace
        workspace={workspace}
        active={page === 'image'}
        editor={editor}
        notify={notify}
        setup={setup}
      />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
