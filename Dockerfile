FROM node:22-alpine AS ui
WORKDIR /ui
COPY frontend/package.json .
RUN npm install --no-fund --no-audit
COPY frontend/ .
ARG VITE_POSTER_ORIGIN=""
RUN npm run build

FROM maven:3.9-eclipse-temurin-21 AS builder
WORKDIR /code
COPY backend/pom.xml .
COPY backend/src src
COPY --from=ui /ui/dist src/main/resources/static
RUN --mount=type=cache,target=/root/.m2 mvn -B -ntp package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=builder /code/target/ticketflow.jar app.jar
USER 10001
ENTRYPOINT ["java","-jar","app.jar"]
