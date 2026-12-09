// ─── KARIXO STORAGE SERVICE ───────────────────────────────────────────────
// File upload and storage abstraction. Uses mock in dev, cloud in production.

import { apiService } from "./apiService";
import { validateUploadFile } from "@/services/storage/file-limits";


export interface UploadResult {
  success: boolean;
  url?: string;
  fileName?: string;
  fileSize?: number;
  error?: string;
}

export interface StorageFile {
  url: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  uploadedAt: string;
}

class StorageService {
  private bucket = "karixo-uploads";

  async upload(
    file: File,
    folder: string = "general"
  ): Promise<UploadResult> {
    const validationError = validateUploadFile(file);
    if (validationError) return { success: false, error: validationError };
    // Mock implementation: convert to base64 and store in localStorage
    if (process.env.NEXT_PUBLIC_USE_MOCK_API === "true" || !process.env.NEXT_PUBLIC_API_URL) {
      return this.uploadMock(file, folder);
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("folder", folder);

    try {
      // Cookie-based auth: same-origin fetch sends the HttpOnly session cookie
      // automatically. No token header, no localStorage token.
      const res = await fetch("/api/files/upload", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "خطا در بارگذاری فایل");

      return {
        success: true,
        url: data.url,
        fileName: data.fileName,
        fileSize: file.size,
      };
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : "خطا در بارگذاری فایل",
      };
    }
  }

  private async uploadMock(file: File, folder: string): Promise<UploadResult> {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const base64 = reader.result as string;
        const key = `karixo_upload_${folder}_${Date.now()}_${file.name}`;
        localStorage.setItem(key, base64);

        resolve({
          success: true,
          url: base64,
          fileName: file.name,
          fileSize: file.size,
        });
      };
      reader.onerror = () => {
        resolve({
          success: false,
          error: "خطا در خواندن فایل",
        });
      };
      reader.readAsDataURL(file);
    });
  }

  async getFileUrl(fileName: string): Promise<string | null> {
    // Search localStorage for the file
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.includes(fileName)) {
        return localStorage.getItem(key);
      }
    }
    return null;
  }

  async deleteFile(fileName: string): Promise<boolean> {
    const res = await apiService.delete(`/files/${encodeURIComponent(fileName)}`);
    return res.success;
  }

  async listFiles(folder?: string): Promise<StorageFile[]> {
    const res = await apiService.get<StorageFile[]>(
      `/files${folder ? `?folder=${encodeURIComponent(folder)}` : ""}`
    );
    return res.data || [];
  }

  getFileIcon(mimeType: string): string {
    if (mimeType.startsWith("image/")) return "🖼️";
    if (mimeType.startsWith("video/")) return "🎬";
    if (mimeType.startsWith("audio/")) return "🎵";
    if (mimeType.includes("pdf")) return "📄";
    if (mimeType.includes("zip") || mimeType.includes("rar")) return "📦";
    return "📎";
  }

  formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} بایت`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} کیلوبایت`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} مگابایت`;
  }
}

export const storageService = new StorageService();
