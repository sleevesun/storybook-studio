// 各测试使用自己的临时目录，不能继承开发服务器的真实书库路径。
delete process.env.STUDIO_SHELF_DIR
delete process.env.STUDIO_LEGACY_SHELF
