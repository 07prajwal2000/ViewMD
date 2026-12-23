import React, { useState } from 'react';
import { FolderOpen, X, AlertTriangle } from 'lucide-react';

interface RelativeAssetsBannerProps {
  assetPaths: string[];
  folderError: string | null;
  onGrantFolderAccess: () => void | Promise<void>;
  compact?: boolean;
}

export const RelativeAssetsBanner: React.FC<RelativeAssetsBannerProps> = ({
  assetPaths,
  folderError,
  onGrantFolderAccess,
  compact = false,
}) => {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed && !folderError) {
    return null;
  }

  const count = assetPaths.length;
  const previewName = assetPaths[0];

  return (
    <div
      className={`flex items-center justify-between gap-3 border-b border-amber-200 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 ${
        compact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-xs sm:text-sm'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {folderError ? (
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
        ) : (
          <FolderOpen className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
        )}
        <span className="truncate">
          {folderError ? (
            folderError
          ) : (
            <>
              {count} relative {count === 1 ? 'asset' : 'assets'}
              {previewName ? (
                <>
                  {' '}(<code className="font-mono text-[0.9em]">{previewName}</code>
                  {count > 1 ? `, +${count - 1} more` : ''})
                </>
              ) : null}{' '}
              cannot be loaded without folder access.
            </>
          )}
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => void onGrantFolderAccess()}
          className="px-2.5 py-1 rounded-md font-medium bg-amber-600 hover:bg-amber-700 text-white transition-colors cursor-pointer whitespace-nowrap"
        >
          Open Folder
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          title="Dismiss"
          className="p-1 rounded-md hover:bg-amber-200/60 dark:hover:bg-amber-900/60 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
