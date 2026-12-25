# Pinned PCRE2 oracle: PHP's preg functions on the PCRE2 that PHP bundles.
# Build: docker build -t refract-oracle-pcre2 oracle/pcre2
FROM php:8.6.1-cli-alpine3.25@sha256:f8de47c5fe9444c5f58d92e16955465c31a6fe7667e0324eaf6d72ac8e54905a
COPY runner.php /runner.php
ENTRYPOINT ["php", "-n", "-d", "memory_limit=1G", "-d", "pcre.jit=1", "/runner.php"]
