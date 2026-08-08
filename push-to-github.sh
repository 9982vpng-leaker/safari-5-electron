#!/bin/bash
# 自动推送到 GitHub 脚本
# 使用方法: ./push-to-github.sh <github-username>

set -e

if [ -z "$1" ]; then
  echo "❌ 错误：需要提供 GitHub 用户名"
  echo ""
  echo "使用方法："
  echo "  ./push-to-github.sh <你的GitHub用户名>"
  echo ""
  echo "例如："
  echo "  ./push-to-github.sh yxdwx9982"
  exit 1
fi

GITHUB_USERNAME="$1"
REPO_NAME="safari-5-electron"
REPO_URL="https://github.com/${GITHUB_USERNAME}/${REPO_NAME}.git"

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "🚀 准备推送到 GitHub"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
echo "目标仓库: ${REPO_URL}"
echo ""

# 检查是否已有 remote
if git remote | grep -q "^origin$"; then
  echo "⚠️  检测到已存在的 origin remote，删除中..."
  git remote remove origin
fi

# 添加 remote
echo "📝 添加 remote..."
git remote add origin "${REPO_URL}"

# 设置分支名称
echo "🌿 设置分支为 main..."
git branch -M main

# 推送
echo "⬆️  推送到 GitHub..."
echo ""
git push -u origin main

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "✅ 成功推送到 GitHub!"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
echo "仓库地址: https://github.com/${GITHUB_USERNAME}/${REPO_NAME}"
echo ""
echo "下一步："
echo "  1. 访问上述地址查看仓库"
echo "  2. 确认是否设置为私有（Private）"
echo "  3. 如需修改，点击 Settings -> Danger Zone -> Change visibility"
echo ""
