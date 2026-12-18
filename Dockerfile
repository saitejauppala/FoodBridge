FROM eclipse-temurin:21-jdk-jammy AS build
WORKDIR /build/backend
COPY backend/mvnw backend/pom.xml ./
COPY backend/.mvn/ .mvn/
RUN sed -i 's/\r$//' mvnw && chmod 0755 mvnw && ./mvnw -B -ntp dependency:go-offline
COPY docs/FoodBridge-OpenAPI.yaml /build/docs/
COPY backend/src/main/ src/main/
RUN ./mvnw -B -ntp -DskipTests package && \
    jar tf target/foodbridge-1.0.0-SNAPSHOT.jar | grep -q BOOT-INF/classes/FoodBridge-OpenAPI.yaml

FROM eclipse-temurin:21-jre-jammy
WORKDIR /app
COPY --from=build --chown=10001:10001 /build/backend/target/foodbridge-1.0.0-SNAPSHOT.jar app.jar
USER 10001:10001
ENTRYPOINT ["java","-XX:MaxRAMPercentage=45","-XX:+UseSerialGC","-XX:ActiveProcessorCount=2","-Xss512k","-Duser.timezone=UTC","-jar","app.jar"]
