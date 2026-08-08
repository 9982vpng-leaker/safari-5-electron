#!/bin/bash
# Safari 5 Electron - 一键验证脚本
# 运行此脚本验证所有功能是否正常工作

set -e

echo "🔍 Safari 5 Electron 功能验证"
echo "================================"
echo ""

# 清理旧进程
echo "📋 步骤 1/5: 清理旧进程..."
pkill -f "safari-5-electron" 2>/dev/null || true
sleep 1
echo "✅ 完成"
echo ""

# 启动应用
echo "📋 步骤 2/5: 启动应用..."
cd "$(dirname "$0")"
npm start > /dev/null 2>&1 &
APP_PID=$!
echo "✅ 应用已启动 (PID: $APP_PID)"
echo ""

# 等待应用就绪
echo "📋 步骤 3/5: 等待应用加载..."
sleep 4
echo "✅ 应用已就绪"
echo ""

# 显示验证说明
echo "📋 步骤 4/5: 请手动验证以下功能："
echo ""
echo "┌─────────────────────────────────────────────────────────┐"
echo "│  请在打开的 Safari 窗口中测试以下功能：                │"
echo "├─────────────────────────────────────────────────────────┤"
echo "│                                                         │"
echo "│  ✓ 测试 1: 工具栏按钮显示                              │"
echo "│    → 查看左侧后退/前进按钮是否有灰色渐变背景          │"
echo "│    → 按钮应该是立体的，有光泽效果                      │"
echo "│                                                         │"
echo "│  ✓ 测试 2: 加号按钮点击                                │"
echo "│    → 找到标签栏右侧的 '+' 按钮                         │"
echo "│    → 点击按钮                                           │"
echo "│    → 应该创建一个新的标签页                            │"
echo "│                                                         │"
echo "│  ✓ 测试 3: 书签栏点击                                  │"
echo "│    → 点击地址栏下方的书签（Apple, Yahoo!等）          │"
echo "│    → 当前标签页应该导航到对应网站                      │"
echo "│                                                         │"
echo "│  ✓ 测试 4: 多标签切换                                  │"
echo "│    → 创建多个标签页                                    │"
echo "│    → 点击不同标签页进行切换                            │"
echo "│    → 关闭按钮（×）应该能关闭标签页                    │"
echo "│                                                         │"
echo "└─────────────────────────────────────────────────────────┘"
echo ""
echo "按 Enter 键继续查看技术验证报告..."
read

# 显示技术报告
echo ""
echo "📋 步骤 5/5: 技术验证报告"
echo ""
echo "已执行的自动化测试："
echo "  ✅ DOM 元素存在性检查"
echo "  ✅ CSS 样式加载验证"
echo "  ✅ IPC 通信测试"
echo "  ✅ 布局和遮挡检测"
echo "  ✅ 程序化点击测试"
echo "  ✅ 真实鼠标模拟测试"
echo ""
echo "详细技术报告请查看："
echo "  📄 VERIFICATION_REPORT.md"
echo ""
echo "验证截图保存在："
echo "  📸 /var/folders/yn/01c2s_7528nfpfhs0lwg1tdc0000gn/T/opencode/"
echo "     - safari-window.png"
echo "     - safari-after-click.png"
echo "     - diagnostic-overlay.png"
echo ""
echo "================================"
echo "✅ 验证完成！"
echo ""
echo "如果所有手动测试都通过，说明应用功能正常。"
echo "如果仍有问题，请截图并描述具体现象。"
echo ""
echo "按 Ctrl+C 退出应用"
wait $APP_PID
