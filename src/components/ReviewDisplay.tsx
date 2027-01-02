import React, { createContext, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowRight, BookOpen, Check, Eye, Palette, Volume2 } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { useSettingsStore } from '@/stores/settingsStore';
import { reviewGlyphs } from '@/utils/reviewText';

export type Neighbor = 'previous' | 'next';
const colors = {
  sky: ['سماوي', '#1683c1'],
  lilac: ['بنفسجي', '#8656d3'],
  mint: ['أخضر', '#178866'],
  sand: ['ذهبي', '#bd8019'],
  rose: ['وردي', '#ce5081'],
  off: ['بلا تمييز', 'transparent'],
} as const;
export type Highlight = keyof typeof colors;
export interface ReviewDisplay {
  immersive: boolean;
  fit: boolean;
  previous: Highlight;
  next: Highlight;
  intensity: number;
}
export const initialDisplay: ReviewDisplay = {
  immersive: true, fit: true, previous:'sky', next:'lilac', intensity: 17,
};
export const ReviewDisplayContext = createContext<ReviewDisplay>(initialDisplay);
export function highlightStyle(display: ReviewDisplay, key: Neighbor): React.CSSProperties | undefined {
  const name = display[key];
  if (!colors[name] || name === 'off') return;
  const opacity = Math.round(display.intensity * 2.55).toString(16).padStart(2,'0');
  return { backgroundColor: colors[name][1] + opacity, borderRadius:'0.16em' };
}

const panels = [
  { id: 'review', label: 'المراجعة', Icon: Eye },
  { id: 'page', label: 'المصحف', Icon: BookOpen },
  { id: 'colors', label: 'التمييز', Icon: Palette },
  { id: 'audio', label: 'الصوت', Icon: Volume2 },
] as const;

function Section({ title, children }: {title: string; children: React.ReactNode}) {
  return <section className="space-y-3 rounded-2xl bg-card border border-border p-4">
    <h3 className="text-base font-bold text-foreground">{title}</h3>
    {children}
  </section>;
}

type Change = (patch: Partial<ReviewDisplay>) => void;

function ContextColors({ value, change }: { value:ReviewDisplay; change:Change }) {
  return <Section title="خلفية الآيتين المجاورتين">
    {(['previous','next'] as const).map(key => {
      const label = key === 'previous' ? 'الآية السابقة' : 'الآية اللاحقة';
      return <fieldset key={key} className="min-w-0 space-y-2">
        <legend className="text-sm font-bold">{label}</legend>
        <div className="grid grid-cols-3 gap-1.5">
          {(Object.keys(colors) as Highlight[]).map(name => {
            const [text, color] = colors[name];
            const active = name === value[key];
            return <button type="button" key={name}
              data-testid={'highlight-'+key+'-'+name} aria-pressed={active}
              onClick={() => change({[key]:name})}
              className={'flex min-h-11 items-center justify-center gap-1 rounded-xl border text-xs ' +
                (active ? 'border-primary text-primary bg-primary/5 font-bold' : 'border-border')}>
              <span className="inline-flex items-center justify-center rounded-full w-4 h-4 shrink-0 border border-foreground/10"
                style={{ backgroundColor: color }}>
                {active && <Check size={12} className={name==='off'?'text-primary':'text-white'} />}
              </span>{text}
            </button>;
          })}
        </div>
      </fieldset>;
    })}
    <label className="block space-y-2 text-sm">وضوح الخلفية <bdi>{value.intensity}%</bdi>
      <input type="range" min={6} max={40} step={1} value={value.intensity} data-testid="highlight-intensity"
        className="w-full accent-primary h-7" onChange={event=>change({intensity:Number(event.target.value)})} />
    </label>
    <div className="rounded-xl border border-border px-2 py-4 text-center text-lg space-y-2" dir="rtl">
      <div><span className="px-2" style={highlightStyle(value,'previous')}>الآية السابقة</span></div>
      <div className="text-sm text-muted-foreground">·········· التّسميع ··········</div>
      <div><span className="px-2" style={highlightStyle(value,'next')}>الآية اللاحقة</span></div>
    </div>
  </Section>;
}

interface Props {
  value: ReviewDisplay;
  change: Change;
  close: () => void;
  order: React.ReactNode;
  review: React.ReactNode;
  reveal: React.ReactNode;
  audio: React.ReactNode;
  fonts: React.ReactNode;
}

export function ReviewSettingsScreen({value, change, close, order, review, reveal, audio, fonts}:Props) {
  const [tab,setTab] = useState<(typeof panels)[number]['id']>('review');
  const face = useSettingsStore(s => s.settings.fonts);
  const hafs = ['uthman','uthmanicHafs','uthmanicHafs22'].includes(face.fontFamily);
  return <Dialog.Root open onOpenChange={open=>{if (!open) close();}}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-background" />
      <Dialog.Content dir="rtl" data-testid="review-settings-screen"
        className="fixed inset-0 z-50 flex min-h-0 flex-col bg-background text-foreground font-arabic outline-none"
        style={{paddingTop:'env(safe-area-inset-top)', paddingBottom:'env(safe-area-inset-bottom)'}}>
        <header className="border-b border-border bg-card shrink-0">
          <div className="max-w-2xl mx-auto px-3 py-2 flex items-center justify-between gap-2">
            <Dialog.Close data-testid="close-review-settings" className="flex items-center gap-1 rounded-lg min-h-11 px-2 text-primary font-bold">
              <ArrowRight size={20}/>عودة
            </Dialog.Close>
            <Dialog.Title className="text-lg font-bold">إعدادات المراجعة</Dialog.Title>
            <Dialog.Close className="min-h-10 rounded-xl bg-primary px-4 font-bold text-primary-foreground">تم</Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">تُحفظ التغييرات تلقائيًا لهذه الجلسة.</Dialog.Description>
          <nav aria-label="أقسام إعدادات المراجعة" className="grid grid-cols-4 max-w-2xl mx-auto">
            {panels.map(({id,label,Icon})=><button type="button" key={id}
              data-testid={'settings-'+id} aria-pressed={tab===id} onClick={()=>setTab(id)}
              className={'flex items-center flex-col justify-center py-2 gap-1 text-sm border-b-2 '+
                (tab===id?'border-primary text-primary bg-primary/5 font-bold':'border-transparent text-muted-foreground')}>
              <Icon size={18}/>{label}
            </button>)}
          </nav>
        </header>
        <div key={tab} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto max-w-2xl p-3 pb-8 space-y-3 review-options">
            {tab==='review' && <>
              <Section title="ترتيب البطاقات">{order}</Section>
              {review}
            </>}
            {tab==='page' && <>
              <Section title="شاشة القراءة">
                <label className="flex items-center justify-between gap-4">
                  <span className="font-bold text-sm">إخفاء الأزرار دائمًا</span>
                  <Switch checked={value.immersive} onCheckedChange={immersive=>change({immersive})} data-testid="immersive-toggle"/>
                </label>
                <p className="text-sm text-muted-foreground">المس المصحف لإظهار الأزرار أربع ثوانٍ. تختفي أثناء السماع والتسميع حتى عند إيقاف هذا الخيار.</p>
                <label className="flex items-center justify-between gap-4 pt-3 border-t border-border">
                  <span className="font-bold text-sm">احتواء الصفحة تلقائيًا</span>
                  <Switch checked={value.fit} onCheckedChange={fit=>change({fit})} data-testid="fit-toggle"/>
                </label>
                <p className="text-sm text-muted-foreground">يُضبط حجم الخط لملء الشاشة من دون رقم الصفحة. تغيير الحجم يدويًا يوقف الاحتواء.</p>
              </Section>
              <Section title="الخط والمسافات">
                <div dir="rtl" lang="ar" className="text-center rounded-xl border border-border py-3 px-2 overflow-auto"
                  style={{fontFamily: hafs ? 'UthmanicHafs22, serif' : 'var(--quran-font-family)',
                    fontSize:value.fit?'1.65rem':face.quranFontSize+'rem',lineHeight:face.lineHeight,fontWeight:hafs?400:face.fontWeight}}>
                  {reviewGlyphs('فَٱجۡعَلۡ أَفۡ‍ِٔدَةٗ مِّنَ ٱلنَّاسِ')}
                </div>
                {fonts}
              </Section>
            </>}
            {tab==='colors' && <><ContextColors value={value} change={change}/>{reveal}</>}
            {tab==='audio' && <Section title="التسميع والكشف والاستماع">{audio}</Section>}
            <p className="text-sm text-center text-muted-foreground">تُحفظ اختياراتك تلقائيًا لهذه الجلسة.</p>
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
