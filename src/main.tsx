import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AppProvider } from "./store";
import "./index.css";
import { VideoWindow, type VideoWindowInit } from "./VideoWindow";

const root = document.getElementById("root")!;
// 独立视频播放窗口：Rust 侧 initialization_script 注入 __F2_VIDEO 后只渲染播放器
const videoInit = (window as { __F2_VIDEO?: VideoWindowInit | null }).__F2_VIDEO;
if (videoInit?.src) {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <VideoWindow init={videoInit} />
    </React.StrictMode>,
  );
} else {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <AppProvider>
        <App />
      </AppProvider>
    </React.StrictMode>,
  );
}
