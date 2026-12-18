import React, { useState, useCallback } from 'react';
import { 
  BookOpen, 
  Rocket, 
  Play,
  Pause,
  Settings2,
  FileText,
  Database,
  FolderOpen,
  MoreHorizontal,
  RefreshCw,
  Loader2,
  Home,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { checkAndUpdate } from '@/services/updateService';
import { checkOTAUpdate, isNativeApp } from '@/services/otaUpdateService';
import { useSettingsStore } from '@/stores/settingsStore';
import { SettingsDialog } from './SettingsDialog';
import { BuildCenterDialog } from './BuildCenterDialog';
import { FullPageEditorDialog } from './FullPageEditorDialog';
import { WorkingDataManager } from './WorkingDataManager';
import { FullFilesViewer } from './FullFilesViewer';
import { DiagnosticModeActivator } from './DiagnosticModeActivator';
import { useDiagnosticModeStore } from '@/stores/diagnosticModeStore';
import { GhareebWord, QuranPage } from '@/types/quran';

interface ToolbarProps {
  isPlaying: boolean;
  onPlayPause: () => void;
  wordsCount: number;
  currentWordIndex: number;
  currentPage?: number;
  pages?: QuranPage[];
  pageWords?: GhareebWord[];
  allWords?: GhareebWord[];
  renderedWords?: GhareebWord[];
  onNavigateToPage?: (page: number) => void;
  onHighlightWord?: (index: number) => void;
  onRefreshData?: () => void;
  onForceRebuild?: () => void;
  /** Reader's main transport controls live in the bottom dock. */
  readerLayout?: boolean;
}

export function Toolbar({ 
  isPlaying, 
  onPlayPause, 
  wordsCount, 
  currentWordIndex,
  currentPage = 1,
  pages = [],
  pageWords = [],
  allWords = [],
  renderedWords = [],
  onNavigateToPage,
  onHighlightWord,
  onRefreshData,
  onForceRebuild,
  readerLayout = false,
}: ToolbarProps) {
  const [showAdminTools, setShowAdminTools] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const { settings } = useSettingsStore();
  const navigate = useNavigate();
  const isDiagnosticEnabled = useDiagnosticModeStore((s) => s.isEnabled);
  const isNative = isNativeApp();
  // In native app, admin tools only visible when diagnostic mode is enabled
  const canShowAdminToggle = !isNative || isDiagnosticEnabled;

  const handleUpdate = useCallback(async () => {
    if (isUpdating) return;
    setIsUpdating(true);

    try {
      // 1. تحديث البيانات (ghareeb, mushaf, etc.)
      const dataUpdated = await checkAndUpdate(
        settings.update?.manifestUrl || '/updates/manifest.json',
      );

      // 2. تحديث كود التطبيق (OTA) — فقط في APK
      let otaUpdated = false;
      if (isNativeApp()) {
        try {
          otaUpdated = await checkOTAUpdate((p) => {
            switch (p.phase) {
              case 'checking':
                toast.loading(p.message, { id: 'ota' });
                break;
              case 'downloading':
              case 'installing':
                toast.loading(p.message, { id: 'ota' });
                break;
              case 'done':
                toast.success(p.message, { id: 'ota' });
                break;
              case 'up-to-date':
                toast.dismiss('ota');
                break;
              case 'error':
                toast.error(p.message, { id: 'ota' });
                break;
            }
          });
        } catch {
          // OTA failed silently — don't block data update success
          toast.dismiss('ota');
        }
      }

      if (dataUpdated) {
        toast.success('تم تحديث البيانات بنجاح!');
      } else if (!otaUpdated) {
        toast.info('كل شيء محدّث بالفعل ✓');
      }
    } catch {
      toast.error('فشل التحديث. تحقق من اتصال الإنترنت.');
    } finally {
      setIsUpdating(false);
    }
  }, [isUpdating, settings.update?.manifestUrl]);

  if(readerLayout) return (
    <header className="w-full min-w-0 font-arabic" dir="rtl" data-ghareeb-header>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-1 sm:gap-3">
        <button type="button" onClick={()=>navigate('/')} title="الرئيسية" className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
          <Home className="h-4 w-4" aria-hidden="true"/>الرئيسية
        </button>
        <DiagnosticModeActivator>
          <h1 className="text-base sm:text-lg font-bold leading-tight text-center text-foreground">بوابة الغريب</h1>
        </DiagnosticModeActivator>
        <button type="button" onClick={handleUpdate} disabled={isUpdating} title={isNative?"تحديث التطبيق والبيانات":"تحديث البيانات"} className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
          {isUpdating?<Loader2 className="h-4 w-4 animate-spin" />:<RefreshCw className="h-4 w-4" aria-hidden="true"/>}تحديث
        </button>
        <SettingsDialog>
          <button type="button" title="الإعدادات العامة" className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
            <Settings2 className="h-4 w-4" aria-hidden="true"/>إعدادات
          </button>
        </SettingsDialog>
      </div>
      {canShowAdminToggle && <div className="flex flex-wrap items-center justify-end gap-1">
        <button className="flex min-h-[36px] items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted" onClick={()=>setShowAdminTools(v=>!v)} aria-expanded={showAdminTools}><MoreHorizontal className="h-4 w-4"/>أدوات الإدارة</button>
                {showAdminTools && (
          <>
            <FullFilesViewer pages={pages} allWords={allWords} onRefresh={onRefreshData}>
              <button className="nav-button min-h-[44px] rounded-lg px-2 flex items-center justify-center gap-1 font-arabic text-xs" title="عرض الملفات">
                <FolderOpen className="w-4 h-4" /> الملفات
              </button>
            </FullFilesViewer>

            <WorkingDataManager allWords={allWords}>
              <button className="nav-button min-h-[44px] rounded-lg px-2 flex items-center justify-center gap-1 font-arabic text-xs" title="مدير التعديلات">
                <Database className="w-4 h-4" /> التعديلات
              </button>
            </WorkingDataManager>

            <FullPageEditorDialog
              currentPage={currentPage}
              pages={pages}
              pageWords={pageWords}
              allWords={allWords}
              renderedWords={renderedWords}
              onNavigateToPage={onNavigateToPage}
              onHighlightWord={onHighlightWord}
              onRefreshData={onRefreshData}
            >
              <button className="nav-button min-h-[44px] rounded-lg px-2 flex items-center justify-center gap-1 font-arabic text-xs" title="محرر الصفحات">
                <FileText className="w-4 h-4" /> المحرر
              </button>
            </FullPageEditorDialog>

            <BuildCenterDialog>
              <button className="nav-button min-h-[44px] rounded-lg px-2 flex items-center justify-center gap-1 font-arabic text-xs" title="مركز البناء">
                <Rocket className="w-4 h-4" /> البناء
              </button>
            </BuildCenterDialog>
          </>
        )}
      </div>}
    </header>
  );

  return (
    <header className="pb-1">
      {/* Title */}
      <DiagnosticModeActivator>
        <div className="flex items-center justify-center gap-2 mb-1">
          <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center">
            <BookOpen className="w-3.5 h-3.5 text-primary" />
          </div>
          <h1 className="text-lg font-bold font-arabic text-foreground">
            حفظ وفهم القرآن
          </h1>
        </div>
      </DiagnosticModeActivator>
      
      <p className="text-[11px] text-muted-foreground font-arabic mb-2 text-center">
        الميسر في غريب القرآن الكريم
      </p>

      {/* Compact toolbar row */}
      <div className="flex items-center justify-center gap-1.5">
        {/* Home */}
        <button
          type="button"
          onClick={() => navigate('/')}
          className="nav-button w-8 h-8 rounded-full flex items-center justify-center"
          title="الرئيسية"
        >
          <Home className="w-3.5 h-3.5" />
        </button>

        {/* Play/Pause */}
        <button
          type="button"
          className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
            isPlaying 
              ? 'bg-primary text-primary-foreground shadow-md' 
              : 'nav-button'
          }`}
          onClick={onPlayPause}
          title={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
        >
          {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 mr-[-1px]" />}
        </button>

        {/* Word counter */}
        {(isPlaying || currentWordIndex >= 0) && wordsCount > 0 && (
          <span className="text-[10px] font-arabic text-muted-foreground bg-muted/60 px-2 py-0.5 rounded-full">
            {currentWordIndex + 1}/{wordsCount}
          </span>
        )}

        <div className="w-px h-5 bg-border mx-0.5" />

        {/* Update button */}
        <button
          type="button"
          onClick={handleUpdate}
          disabled={isUpdating}
          className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
            isUpdating 
              ? 'bg-primary/10 text-primary' 
              : 'nav-button'
          }`}
          title={isNativeApp() ? "تحديث التطبيق والبيانات" : "تحديث البيانات"}
        >
          {isUpdating ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
        </button>

        <div className="w-px h-5 bg-border mx-0.5" />

        {/* Settings */}
        <SettingsDialog>
          <button className="nav-button w-8 h-8 rounded-full flex items-center justify-center" title="الإعدادات">
            <Settings2 className="w-3.5 h-3.5" />
          </button>
        </SettingsDialog>

        {/* Admin toggle - hidden in native app unless diagnostic mode */}
        {canShowAdminToggle && (
          <button
            onClick={() => setShowAdminTools(!showAdminTools)}
            className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
              showAdminTools ? 'bg-primary/15 border border-primary/30' : 'nav-button'
            }`}
            title="أدوات الإدارة"
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
        )}

        {showAdminTools && (
          <>
            <FullFilesViewer pages={pages} allWords={allWords} onRefresh={onRefreshData}>
              <button className="nav-button w-8 h-8 rounded-full flex items-center justify-center" title="عرض الملفات">
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
            </FullFilesViewer>

            <WorkingDataManager allWords={allWords}>
              <button className="nav-button w-8 h-8 rounded-full flex items-center justify-center" title="مدير التعديلات">
                <Database className="w-3.5 h-3.5" />
              </button>
            </WorkingDataManager>

            <FullPageEditorDialog
              currentPage={currentPage}
              pages={pages}
              pageWords={pageWords}
              allWords={allWords}
              renderedWords={renderedWords}
              onNavigateToPage={onNavigateToPage}
              onHighlightWord={onHighlightWord}
              onRefreshData={onRefreshData}
            >
              <button className="nav-button w-8 h-8 rounded-full flex items-center justify-center" title="محرر الصفحات">
                <FileText className="w-3.5 h-3.5" />
              </button>
            </FullPageEditorDialog>

            <BuildCenterDialog>
              <button className="nav-button w-8 h-8 rounded-full flex items-center justify-center" title="مركز البناء">
                <Rocket className="w-3.5 h-3.5" />
              </button>
            </BuildCenterDialog>
          </>
        )}
      </div>
    </header>
  );
}
