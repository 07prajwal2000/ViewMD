import React, { useState } from 'react';
import { Edit3, Columns, Eye, Save } from 'lucide-react';
import type { ViewerHeaderActionProps } from '../../types/plugin';
import {
  getStoredImageViewMode,
  setStoredImageViewMode,
  isSvgFile,
  type ImageViewMode,
} from './utils';

export const ImageToolbar: React.FC<ViewerHeaderActionProps> = ({ tab, onSave }) => {
  const [currentMode, setCurrentMode] = useState<ImageViewMode>(getStoredImageViewMode);

  if (!isSvgFile(tab.name)) {
    return (
      <span className="px-2.5 py-1 rounded-md text-xs font-medium text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 select-none">
        Image Preview (Read-only)
      </span>
    );
  }

  const handleModeChange = (mode: ImageViewMode) => {
    setStoredImageViewMode(mode);
    setCurrentMode(mode);
    window.dispatchEvent(new CustomEvent('viewmd:image-viewmode-change', { detail: mode }));
  };

  return (
    <div className="flex items-center gap-2">
      <div className="flex items-center bg-gray-200/70 dark:bg-gray-800 p-0.5 rounded-lg border border-gray-300 dark:border-gray-700 text-xs select-none">
        <button
          type="button"
          onClick={() => handleModeChange('edit')}
          title="Edit SVG Source"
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
          title="Split View (SVG Source & Preview)"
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
          title="Preview SVG"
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
        <span>Save</span>
      </button>
    </div>
  );
};
