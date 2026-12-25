# Keep kotlinx.serialization DTOs and serializers intact under R8
-keepattributes *Annotation*, InnerClasses, Signature, EnclosingMethod
-keep,includedescriptorclasses class com.mindmaplocal.android.core.model.** { *; }
-keep,includedescriptorclasses class com.mindmaplocal.android.data.sync.** { *; }
-keep class **$$serializer { *; }
-keepclassmembers class * {
    *** Companion;
}
-keepclasseswithmembers class * {
    public <init>(kotlinx.serialization.internal.SerializationConstructorMarker, ...);
}

# Keep Room entities, DAOs, and generated implementations
-keep class com.mindmaplocal.android.data.local.** { *; }

# Silence benign optional warnings from OkHttp / JSR305
-dontwarn org.codehaus.mojo.animal_sniffer.IgnoreJRERequirement
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
