FROM python:3.12-slim

WORKDIR /app

# The app uses only the Python standard library; nothing to pip install.
COPY *.py *.html *.json ./
COPY static ./static

# Inside a container the server must listen on all interfaces.
# Publish it to localhost only:  docker run -p 127.0.0.1:9080:9080 -v swl-data:/data ...
ENV SWL_HOST=0.0.0.0 \
    SWL_PORT=9080 \
    SWL_NO_BROWSER=1 \
    SWL_DB_PATH=/data/schedule.sqlite3

VOLUME /data
EXPOSE 9080

# Pass the weather key at runtime: -e OPENWEATHER_API_KEY=...
CMD ["python", "server.py"]
