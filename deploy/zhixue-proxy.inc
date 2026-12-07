# 打在 zhixue 各个 location 里的反代头（location 里 include 使用）
proxy_http_version 1.1;
proxy_set_header Host              $host;
proxy_set_header X-Real-IP         $remote_addr;
proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header Upgrade           $http_upgrade;
proxy_set_header Connection        "";
proxy_read_timeout 30s;
proxy_send_timeout 30s;
proxy_hide_header X-Powered-By;
proxy_hide_header Server;
