"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Image from "next/image";
import { Upload, X, Image as ImageIcon, File as FileIcon, AlertCircle } from "lucide-react";
import { Button } from "./Button";
import { validateUploadFile } from "@/services/storage/file-limits";

interface UploadedFile {
  id: string;
  file: File;
  preview?: string;
}

interface FileUploadWithPreviewProps {
  label?: string;
  accept?: string;
  maxSizeMB?: number;
  maxFiles?: number;
  onChange?: (files: File[]) => void;
  value?: File[];
  hint?: string;
  error?: string;
}

export function FileUploadWithPreview({
  label,
  accept = "image/*,.pdf",
  maxSizeMB = 5,
  maxFiles = 5,
  onChange,
  value = [],
  hint,
  error,
}: FileUploadWithPreviewProps) {
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = useCallback(
    (fileList: FileList) => {
      const newFiles: UploadedFile[] = [];
      const maxBytes = Math.min(maxSizeMB * 1024 * 1024, 5 * 1024 * 1024);
      let firstError: string | null = null;
      for (const file of Array.from(fileList).slice(0, maxFiles - files.length)) {
        const validationError = validateUploadFile(file) ??
          (file.size > maxBytes ? `حجم فایل باید حداکثر ${Math.min(maxSizeMB, 5)} مگابایت باشد` : null);
        if (validationError) {
          firstError ??= validationError;
          continue;
        }
        const preview = file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
        newFiles.push({ id: `tmp_${Date.now()}_${file.name}`, file, preview });
      }
      setUploadError(firstError);
      const updated = [...files, ...newFiles];
      setFiles(updated);
      onChange?.(updated.map((f) => f.file));
    },
    [files, maxFiles, maxSizeMB, onChange]
  );

  // Latest file list for unmount cleanup (avoids a stale closure in the effect).
  const filesRef = useRef(files);
  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  // Revoke every object URL on unmount so previews never leak.
  useEffect(() => {
    return () => {
      filesRef.current.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
    };
  }, []);

  const removeFile = (id: string) => {
    const removed = files.find((f) => f.id === id);
    // Revoke only the removed file's preview — the remaining thumbnails stay intact.
    removed?.preview && URL.revokeObjectURL(removed.preview);
    const updated = files.filter((f) => f.id !== id);
    setFiles(updated);
    onChange?.(updated.map((f) => f.file));
  };

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer.files.length) {
        handleFiles(e.dataTransfer.files);
      }
    },
    [handleFiles]
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      if (e.clipboardData.files.length) {
        handleFiles(e.clipboardData.files);
      }
    },
    [handleFiles]
  );

  return (
    <div className="w-full">
      {/* Not a <label>: the control below is a button that already carries its
          own accessible name via aria-label. */}
      {label && <span className="block text-sm font-medium text-text-secondary mb-1.5">{label}</span>}

      {/* Native <button> so the dropzone is reachable by Tab and activated by
          Enter/Space — the drag-and-drop path stays as a pointer enhancement. */}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDrop={handleDrop}
        onDragOver={(e) => e.preventDefault()}
        onPaste={handlePaste}
        aria-label={label ? `${label} — انتخاب فایل` : "انتخاب فایل"}
        className={`w-full border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all
          focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg ${
          error || uploadError ? "border-danger bg-danger/5" : "border-border hover:border-border-light bg-bg"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple
          onChange={(e) => e.target.files && handleFiles(e.target.files)}
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
        />
        <Upload size={28} className="mx-auto text-text-muted mb-2" aria-hidden="true" />
        <p className="text-sm font-medium">فایل را اینجا رها کنید یا کلیک کنید</p>
        <p className="text-xs text-text-muted mt-1">
          حداکثر {Math.min(maxSizeMB, 5)} مگابایت • حداکثر {maxFiles} فایل
          {hint && ` • ${hint}`}
        </p>
      </button>

      {(uploadError || error) && <p className="mt-2 text-xs text-danger">{uploadError || error}</p>}

      {files.length > 0 && (
        <div className="mt-3 space-y-2">
          {files.map((f) => {
            const isImage = f.file.type.startsWith("image/");
            return (
              <div key={f.id} className="flex items-center gap-2 bg-surface border border-border rounded-xl p-3">
                <div className="relative w-12 h-12 rounded-lg bg-bg flex items-center justify-center shrink-0 overflow-hidden">
                  {isImage && f.preview ? (
                    <Image
                      src={f.preview}
                      alt={f.file.name}
                      fill
                      sizes="3rem"
                      unoptimized
                      className="object-cover"
                    />
                  ) : (
                    <FileIcon size={20} className="text-text-muted" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium truncate">{f.file.name}</div>
                  <div className="text-[10px] text-text-muted">
                    {(f.file.size / 1024).toFixed(1)} کیلوبایت
                  </div>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    removeFile(f.id);
                  }}
                  className="p-1 rounded-lg hover:bg-surface-hover text-text-muted hover:text-danger transition-colors shrink-0"
                  aria-label="حذف"
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {files.length === maxFiles && (
        <p className="text-xs text-warning mt-2">حداکثر تعداد فایل‌ها انتخاب شد</p>
      )}
    </div>
  );
}
