#!/bin/bash
# Tạo database dev/test/demo và hai tài khoản. Image MySQL chạy file này khi volume còn trống.
# Chạy trong subshell vì entrypoint có thể source file thay vì thực thi.
(
  set -euo pipefail

  # Mật khẩu được chèn vào SQL nên chỉ nhận chữ và số. Không in giá trị.
  for name in MYSQL_ROOT_PASSWORD DB_MIGRATOR_PASSWORD DB_APP_PASSWORD; do
    if [[ ! "${!name:-}" =~ ^[A-Za-z0-9]+$ ]]; then
      echo "Biến ${name} phải khác rỗng và chỉ gồm chữ, số." >&2
      exit 1
    fi
  done

  # Trong GRANT cấp database, "_" là ký tự đại diện nên phải viết "\_".
  MYSQL_PWD="${MYSQL_ROOT_PASSWORD}" mysql -uroot <<SQL
CREATE DATABASE helpdesk_dev CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE helpdesk_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE helpdesk_demo CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE USER 'helpdesk_migrator'@'%' IDENTIFIED BY '${DB_MIGRATOR_PASSWORD}';
CREATE USER 'helpdesk_app'@'%' IDENTIFIED BY '${DB_APP_PASSWORD}';

GRANT ALL PRIVILEGES ON \`helpdesk\_dev\`.* TO 'helpdesk_migrator'@'%';
GRANT ALL PRIVILEGES ON \`helpdesk\_test\`.* TO 'helpdesk_migrator'@'%';
GRANT ALL PRIVILEGES ON \`helpdesk\_demo\`.* TO 'helpdesk_migrator'@'%';

GRANT SELECT, INSERT, UPDATE, DELETE ON \`helpdesk\_dev\`.* TO 'helpdesk_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON \`helpdesk\_test\`.* TO 'helpdesk_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON \`helpdesk\_demo\`.* TO 'helpdesk_app'@'%';
SQL
)
