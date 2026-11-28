Pod::Spec.new do |s|
  s.name             = 'RConfig'
  s.version          = '5.0.0'
  s.summary          = 'Remote config, A/B experiments and server-driven UI for iOS — Swift API over the rconfig KMP SDK.'
  s.homepage         = 'https://github.com/therajanmaurya/kmp-remote-config'
  s.license          = { :type => 'Apache-2.0', :file => 'LICENSE' }
  s.author           = { 'Rajan Maurya' => 'https://github.com/therajanmaurya' }
  s.source           = { :git => 'https://github.com/therajanmaurya/kmp-remote-config.git', :tag => s.version.to_s }
  s.ios.deployment_target = '15.0'
  s.swift_version    = '5.9'
  # Build first: ./gradlew :cmp-remote-config-compose:assembleRConfigCoreReleaseXCFramework
  s.vendored_frameworks = 'cmp-remote-config-compose/build/XCFrameworks/release/RConfigCore.xcframework'
  s.source_files     = 'ios/Sources/RConfig/**/*.swift'
  s.frameworks       = 'UIKit', 'SwiftUI'
  # No x86_64 simulator slice: Compose Multiplatform publishes no iosX64 artifact (TARGET_MATRIX.md).
  s.pod_target_xcconfig  = { 'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64' }
  s.user_target_xcconfig = { 'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64' }
end
