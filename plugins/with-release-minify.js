const {
  withAppBuildGradle,
  withGradleProperties,
} = require("expo/config-plugins");

const RELEASE_FLAGS = {
  "android.enableMinifyInReleaseBuilds": "true",
  "android.enableShrinkResourcesInReleaseBuilds": "true",
  "android.r8.optimizedResourceShrinking": "true",
};

// 릴리스 빌드 코드 난독화·최적화·리소스 축소 켜기
module.exports = function withReleaseMinify(config) {
  const withFlags = withGradleProperties(config, (next) => {
    const others = next.modResults.filter(
      (item) => item.type !== "property" || !(item.key in RELEASE_FLAGS),
    );
    next.modResults = [
      ...others,
      ...Object.entries(RELEASE_FLAGS).map(([key, value]) => ({
        type: "property",
        key,
        value,
      })),
    ];
    return next;
  });
  return withAppBuildGradle(withFlags, (next) => {
    next.modResults.contents = next.modResults.contents.replace(
      'getDefaultProguardFile("proguard-android.txt")',
      'getDefaultProguardFile("proguard-android-optimize.txt")',
    );
    return next;
  });
};
