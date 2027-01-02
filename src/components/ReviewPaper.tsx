import React, { useContext, useLayoutEffect, useRef } from 'react';
import { useSettingsStore } from '@/stores/settingsStore';
import { ReviewDisplayContext } from './ReviewDisplay';
import './review-paper.css';

// Measure the final DOM including the actual typeface, waqf signs, basmala,
// headings, verse markers and invisible blanks. Each page of a passage fits
// independently. Never scale the controls, crop a line, or split a word.
export function ReviewPaper({page, children, style}: {
  page: number;
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  const {fit} = useContext(ReviewDisplayContext);
  const fonts = useSettingsStore(s => s.settings.fonts);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const paper = root.current;
    const viewport = paper?.closest<HTMLElement>('[data-review-scroll-container]');
    const live = viewport?.closest<HTMLElement>('[data-testid="review-live"]');
    const text = paper?.querySelector<HTMLElement>('.quran-page');
    if (!viewport || !live || !paper || !text) return;
    let disposed = false;
    const measure = () => {
      if (disposed || !viewport.clientHeight || !paper.clientWidth) return;
      const hidden = live.dataset.controlsHidden === 'true';
      // A temporary touch toolbar must not make the words microscopic.
      const area = hidden ? viewport.clientHeight : live.clientHeight;
      paper.style.minHeight = fit ? area+'px' : '';
      const set = (size:number) => paper.style.setProperty('--review-size', size+'px');
      if (!fit) {
        paper.style.setProperty('--review-size', fonts.quranFontSize+'rem');
        return;
      }
      const available = area - 24;
      const fits = (size:number) => {
        set(size);
        return text.offsetHeight <= available && text.scrollWidth <= text.clientWidth + 1;
      };
      // On very small screens preserve scroll rather than clipping the text.
      let low = 9, high = 46;
      for (let n=0; n<9; n++) {
        const mid=(low+high)/2;
        if (fits(mid)) low=mid;
        else high=mid;
      }
      set(Math.floor(low*10)/10);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(live);
    const fontsReady = document.fonts;
    void fontsReady?.ready.then(measure);
    fontsReady?.addEventListener('loadingdone',measure);
    return () => {
      disposed = true;
      observer.disconnect();
      fontsReady?.removeEventListener('loadingdone',measure);
    };
  },[page,fit,fonts.fontFamily,fonts.quranFontSize,fonts.lineHeight,fonts.fontWeight]);
  return <div ref={root} dir="rtl" data-fit-page={fit} className="review-paper" style={style}>{children}</div>;
}
