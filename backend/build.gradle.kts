// SQL-Bühne backend: serves the frontend and turns a SELECT into step JSON using a local Oracle.
plugins {
    java
    id("org.springframework.boot") version "4.2.0"
}

group = "io.github.peilicode"
version = "0.5.0"

java {
    toolchain { languageVersion = JavaLanguageVersion.of(21) }
}

repositories { mavenCentral() }

dependencies {
    implementation(platform(org.springframework.boot.gradle.plugin.SpringBootPlugin.BOM_COORDINATES))
    implementation("org.springframework.boot:spring-boot-starter-web")
    implementation("com.github.jsqlparser:jsqlparser:5.4")
    implementation("com.oracle.database.jdbc:ojdbc11:23.26.4.0.0")

    testImplementation(platform(org.springframework.boot.gradle.plugin.SpringBootPlugin.BOM_COORDINATES))
    testImplementation("org.springframework.boot:spring-boot-starter-test")
    testImplementation("org.testcontainers:testcontainers-oracle-free:2.0.5")
    testImplementation("org.testcontainers:testcontainers-junit-jupiter:2.0.5")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform { excludeTags("oracle", "record") }
    systemProperty("sqlbuehne.repoRoot", rootDir.parentFile.absolutePath)
}

// Integration tests against Oracle Free (Podman/Docker): ./gradlew oracleTest
val oracleTest by tasks.registering(Test::class) {
    description = "Runs the Oracle integration tests (needs Podman or Docker)."
    group = "verification"
    testClassesDirs = sourceSets.test.get().output.classesDirs
    classpath = sourceSets.test.get().runtimeClasspath
    useJUnitPlatform { includeTags("oracle") }
    outputs.upToDateWhen { false } // the database is not a Gradle input: always run
    systemProperty("sqlbuehne.repoRoot", rootDir.parentFile.absolutePath)
    systemProperty("sqlbuehne.debugSteps", "true")
    val dump = layout.buildDirectory.dir("step-docs").get().asFile
    systemProperty("sqlbuehne.dumpDir", dump.absolutePath)
    doFirst { dump.deleteRecursively() } // step documents written by the tests, checked by validate_json.py
    testLogging { events("passed", "failed", "skipped"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}

// Records the solution animations of tasks/*.json for demo mode: ./gradlew recordTasks (tools/record_tasks.sh)
val recordTasks by tasks.registering(Test::class) {
    description = "Writes frontend/demo/tasks/ from tasks/*.json using Oracle."
    group = "application"
    testClassesDirs = sourceSets.test.get().output.classesDirs
    classpath = sourceSets.test.get().runtimeClasspath
    useJUnitPlatform { includeTags("record") }
    outputs.upToDateWhen { false }
    systemProperty("sqlbuehne.repoRoot", rootDir.parentFile.absolutePath)
    testLogging { events("passed", "failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}

tasks.named<org.springframework.boot.gradle.tasks.run.BootRun>("bootRun") {
    workingDir = rootDir
    // start.sh / start.cmd pass a temp file; the app writes the start link (with token) into it.
    systemProperty("sqlbuehne.urlFile", (findProperty("urlFile") ?: "").toString())
}
