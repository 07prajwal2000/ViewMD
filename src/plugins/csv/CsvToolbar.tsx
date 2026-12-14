import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, Columns, Eye, Save, Table2, AlertTriangle } from 'lucide-react';
import type { ViewerHeaderActionProps } from '../../types/plugin';
import { parseCsv, type CsvViewMode } from './parser';
import { getStoredCsvViewMode, setStoredCsvViewMode } from './utils';

export const CsvToolbar: React.FC<ViewerHeaderActionProps> = ({ tab, onSave }) => {
  const [currentMode, setCurrentMode] = useState<CsvViewMode>(getStoredCsvViewMode);

  useEffect(() => {
    const handler = (e: Event) => {
      const customEvent = e as CustomEvent<CsvViewMode>;
      if (customEvent.detail) {
        setCurrentMode(customEvent.detail);
      }
    };

    window.addEventListener('viewmd:csv-viewmode-change', handler);
    return () => window.removeEventListener('viewmd:csv-viewmode-change', handler);
  }, []);

  const rawText = typeof tab.content === 'string' ? tab.content : '';
  const summary = useMemo(() => {
    const parsed = parseCsv(rawText);
    return {
      isValid: parsed.isValid,
      rowCount: parsed.rows.length,
      colCount: parsed.headers.length,
    };
  }, [rawText]);

  const handleModeChange = (mode: CsvViewMode) => {
    setStoredCsvViewMode(mode);
    setCurrentMode(mode);
    window.dispatchEvent(new CustomEvent('viewmd:csv-viewmode-change', { detail: mode }));
  };

  return (
    <div className="flex items-center gap-2 select-none">
      {/* 3-Switch Segment Control */}
      <div className="flex items-center bg-gray-200/70 dark:bg-gray-800 p-0.5 rounded-lg border border-gray-300 dark:border-gray-700 text-xs">
        <button
          type="button"
          onClick={() => handleModeChange('edit')}
          title="Edit Raw CSV"
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
            currentMode === 'edit'
              ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-xs'
              : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
          }`}
        >
          <Edit3 className="w-3.5 h-3.5" />
          <span>Edit</span>
        </button>

        <button
          type="button"
          onClick={() => handleModeChange('split')}
          title="Split View (Edit & Preview)"
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
            currentMode === 'split'
              ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-xs'
              : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
          }`}
        >
          <Columns className="w-3.5 h-3.5" />
          <span>Split</span>
        </button>

        <button
          type="button"
          onClick={() => handleModeChange('preview')}
          title="Preview Table"
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
            currentMode === 'preview'
              ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-xs'
              : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
          }`}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>Preview</span>
        </button>
      </div>

      {/* CSV Dimensions / Status Pill */}
      {summary.isValid ? (
        <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-gray-700 text-xs">
          <Table2 className="w-3.5 h-3.5 text-teal-500" />
          <span>
            {summary.rowCount} {summary.rowCount === 1 ? 'row' : 'rows'}
          </span>
          <span className="text-gray-300 dark:text-gray-600">•</span>
          <span>
            {summary.colCount} {summary.colCount === 1 ? 'col' : 'cols'}
          </span>
        </div>
      ) : (
        <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/50 text-xs">
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>Invalid CSV</span>
        </div>
      )}

      {/* Save Button */}
      <button
        type="button"
        onClick={() => onSave()}
        disabled={!tab.isDirty && !tab.isInMemory}
        title={
          tab.isDirty || tab.isInMemory
            ? 'Save to disk / local project (Ctrl+S)'
            : 'All changes saved to disk'
        }
        className={`flex items-center gap-1.5 px-3 py-1 text-xs rounded-lg font-medium transition-all ${
          tab.isDirty || tab.isInMemory
            ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs cursor-pointer'
            : 'bg-transparent text-gray-400 dark:text-gray-500 cursor-default opacity-60'
        }`}
      >
        <Save className="w-3.5 h-3.5" />
        <span>{tab.isDirty || tab.isInMemory ? 'Save' : 'Saved'}</span>
      </button>
    </div>
  );
};
