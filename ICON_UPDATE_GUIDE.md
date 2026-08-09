# 🎨 Safari 指南针图标更新指南

## 当前状态

✅ v0.2.3 已发布 - 快捷方式修复完成  
⏳ 等待更新为真正的 Safari 指南针图标

---

## 📋 更新图标步骤

### 方式 1：使用自动化脚本（推荐）

1. **保存 WebP 图标**
   - 将你的 Safari 指南针 WebP 图标保存为：
     ```
     /Users/a9982/OpenCode/safari-5-electron/safari-compass.webp
     ```

2. **运行转换脚本**
   ```bash
   cd /Users/a9982/OpenCode/safari-5-electron
   ./convert-icon.sh
   ```

3. **打包新版本**
   ```bash
   npm run dist -- --win
   ```

4. **完成！** 新的安装程序将包含真正的 Safari 指南针图标

---

### 方式 2：手动转换

如果你已经有 PNG 或其他格式的图标：

```bash
cd /Users/a9982/OpenCode/safari-5-electron

# 如果是 WebP
magick /path/to/safari-compass.webp -resize 512x512 build/icon.png

# 如果是 PNG (调整大小)
magick /path/to/safari-compass.png -resize 512x512 build/icon.png

# 如果是 ICNS (Mac 图标)
magick /path/to/safari-compass.icns -resize 512x512 build/icon.png

# 转换为 ICO
magick build/icon.png -define icon:auto-resize=256,128,64,48,32,16 build/icon.ico

# 打包
npm run dist -- --win
```

---

## 🔍 验证图标

打包完成后，检查：

1. **安装程序图标**
   - 文件：`release/Safari-Setup-0.2.4.exe`
   - 右键 → 属性 → 查看图标

2. **应用程序图标**
   - 安装后在桌面/开始菜单查看快捷方式图标

3. **运行中的应用图标**
   - 任务栏图标

---

## 📦 当前图标文件

```
build/icon.png     - 512x512 PNG (源文件)
build/icon.ico     - 多尺寸 ICO (Windows)
```

---

## 🚀 准备发布 v0.2.4

图标更新完成后：

```bash
# 更新版本
# (已在 package.json 中手动改为 0.2.4)

# 提交更改
git add -A
git commit -m "Update to real Safari compass icon"
git push origin main

# 创建 Release
gh release create v0.2.4 \
  --title "Safari 5 Electron v0.2.4 - Real Safari Icon" \
  --notes "## 🎨 真正的 Safari 指南针图标..." \
  release/Safari-Setup-0.2.4.exe
```

---

## ⚠️ 注意事项

- WebP 文件必须是高分辨率（建议 512x512 或更大）
- 转换后的 ICO 包含多种尺寸以适配不同显示场景
- 安装程序和应用都会使用同一个图标

---

**准备好图标后告诉我，我会立即完成打包和发布！**
