"use client";

import { useState, useRef } from "react";
import { Upload, File as FileIcon, X, Image as ImageIcon } from "lucide-react";
import { validateUploadFile } from "@/services/storage/file-limits";

interface FileUploaderProps {
  label?: string;
  accept?: string;
  maxSizeMB?: number;
  multiple?: boolean;
  onUpload: (files: File[]) => void;
  hint?: string;
}

export function FileUploader({
  label,
  accept = "image/*,.pdf",
  maxSizeMB = 5,
  multiple = false,
  onUpload,
  hint,
}: FileUploaderProps) {
  const [dragging, setDragging] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string>("");
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList) return;
    const arr = Array.from(fileList);
    const maxBytes = Math.min(maxSizeMB * 1024 * 1024, 5 * 1024 * 1024);
    const invalid = arr.find((f) => f.size > maxBytes || validateUploadFile(f));
    if (invalid) {
      setError(validateUploadFile(invalid) ?? `فایل انتخابی باید حداکثر ${Math.min(maxSizeMB, 5)} مگابایت باشد`);
      return;
    }
    setError("");
    setFiles(multiple ? [...files, ...arr] : arr);
    onUpload(multiple ? [...files, ...arr] : arr);
  };

  const remove = (i: number) => {
    const newFiles = files.filter((_, idx) => idx !== i);
    setFiles(newFiles);
    onUpload(newFiles);
  };

  return (
    <div className="w-full">
      {/* Not a <label>: the control below is a button that already carries its
          own accessible name via aria-label. */}
      {label && <span className="block text-sm font-medium text-text-secondary mb-1.5">{label}</span>}

      {/* Native <button> so the dropzone is reachable by Tab and activated by
          Enter/Space — drag-and-drop stays as a pointer enhancement. */}
      <button
        type="button"
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        aria-label={label ? `${label} — انتخاب فایل` : "انتخاب فایل"}
        className={`w-full border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all
          focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg ${
          dragging ? "border-accent bg-accent/5" : "border-border hover:border-border-light bg-bg"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          onChange={(e) => handleFiles(e.target.files)}
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
        />
        <Upload size={28} className="mx-auto text-text-muted mb-2" aria-hidden="true" />
        <p className="text-sm font-medium">فایل را اینجا رها کنید یا کلیک کنید</p>
        <p className="text-xs text-text-muted mt-1">
          حداکثر {maxSizeMB.toLocaleString("fa-IR")} مگابایت
          {hint && ` • ${hint}`}
        </p>
      </button>

      {error && <p className="mt-2 text-xs text-danger">{error}</p>}

      {files.length > 0 && (
        <div className="mt-3 space-y-2">
          {files.map((file, i) => (
            <div key={i} className="flex items-center gap-2 bg-surface border border-border rounded-xl p-3">
              <div className="w-8 h-8 rounded-lg bg-accent/10 flex items-center justify-center text-accent">
                {file.type.startsWith("image/") ? <ImageIcon size={16} /> : <FileIcon size={16} />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-xs font-medium truncate">{file.name}</div>
                <div className="text-[10px] text-text-muted">
                  {(file.size / 1024).toFixed(1)} کیلوبایت
                </div>
              </div>
              <button
                onClick={(e) => { e.stopPropagation(); remove(i); }}
                className="p-1 rounded-lg hover:bg-surface-hover text-text-muted hover:text-danger transition-colors"
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
