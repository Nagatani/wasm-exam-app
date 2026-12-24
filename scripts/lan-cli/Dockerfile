# Runs scripts/lan.sh on a host without bash (scripts/lan.cmd, Windows). It
# drives the host's Docker through its socket. After a change here, raise the
# tag in lan.cmd.
FROM docker:29-cli
RUN apk add --no-cache bash tzdata
# Names the backups by local time.
ENV TZ=Asia/Tokyo LAN_COMMAND=scripts\\lan.cmd
WORKDIR /repo
# A clone made before .gitattributes keeps CRLF in the scripts a pull didn't
# touch; LF is what git expects of them, so this shows as no change.
COPY entrypoint.sh /entrypoint.sh
RUN sed -i 's/\r$//' /entrypoint.sh
ENTRYPOINT ["bash", "/entrypoint.sh"]
