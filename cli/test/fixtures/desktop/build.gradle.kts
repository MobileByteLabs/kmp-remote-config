plugins {
    kotlin("jvm") version "2.4.20"
    application
}

group = "com.example.desk"

dependencies {
    implementation("org.slf4j:slf4j-simple:2.0.13")
}

application { mainClass.set("com.example.desk.MainKt") }
