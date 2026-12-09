import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "کاریکسو | Karixo",
    short_name: "کاریکسو",
    description: "بازار آنلاین خدمات؛ ارتباط امن مشتریان و متخصصین",
    start_url: "/",
    display: "standalone",
    background_color: "#09090b",
    theme_color: "#3b82f6",
    dir: "rtl",
    lang: "fa",
    categories: ["business", "productivity", "utilities"],
    icons: [
      {
        src: "/brand/logo/icon-192x192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/brand/logo/icon-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
