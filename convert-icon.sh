#!/bin/bash
# Safari Icon Conversion Script
# 使用方法：将 Safari 指南针 WebP 图标保存为 safari-compass.webp 到项目根目录，然后运行此脚本

set -e

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
cd "$SCRIPT_DIR"

echo "🎨 Safari 图标转换脚本"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

# 检查 ImageMagick
if ! command -v magick &> /dev/null; then
    echo "❌ 错误：需要安装 ImageMagick"
    echo "运行: brew install imagemagick"
    exit 1
fi

# 检查输入文件
if [ ! -f "safari-compass.webp" ]; then
    echo "❌ 错误：找不到 safari-compass.webp"
    echo ""
    echo "请将 Safari 指南针 WebP 图标保存为："
    echo "  $SCRIPT_DIR/safari-compass.webp"
    echo ""
    echo "然后重新运行此脚本。"
    exit 1
fi

echo "✅ 找到图标文件: safari-compass.webp"
echo ""

# 创建 build 目录
mkdir -p build

# 转换为 PNG
echo "🔄 转换为 PNG..."
magick safari-compass.webp -resize 512x512 build/icon.png
echo "✅ 创建: build/icon.png"

# 转换为 ICO (多尺寸)
echo "🔄 转换为 ICO (多尺寸: 256, 128, 64, 48, 32, 16)..."
magick build/icon.png -define icon:auto-resize=256,128,64,48,32,16 build/icon.ico
echo "✅ 创建: build/icon.ico"

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "🎉 图标转换完成！"
echo ""
echo "生成的文件："
ls -lh build/icon.png build/icon.ico
echo ""
echo "下一步："
echo "  1. 运行: npm run dist -- --win"
echo "  2. 测试新图标"
echo "  3. 提交更改: git add -A && git commit -m 'Update to real Safari compass icon'"
echo "  4. 发布新版本"
echo ""
