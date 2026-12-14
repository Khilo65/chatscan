Pod::Spec.new do |s|
  s.name = 'ChatScanICloud'
  s.version = '0.1.0'
  s.summary = 'Exports finished ChatScan documents to iCloud Drive'
  s.homepage = 'https://github.com/Khilo65/chatscan'
  s.license = 'MIT'
  s.author = 'Cruxible Corp.'
  s.source = { :git => 'https://github.com/Khilo65/chatscan.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
