Pod::Spec.new do |s|
  s.name = 'PrinterLink'
  s.version = '0.1.0'
  s.summary = 'Moves bytes to a label printer over the local network'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Yoyos'
  s.homepage = 'https://github.com/jorgeluis594/yoyos'
  s.platforms = { :ios => '16.4' }
  s.source = { :path => '.' }
  s.static_framework = true
  s.swift_version = '5.9'
  s.source_files = '*.swift'
  s.frameworks = 'Network'
  s.dependency 'ExpoModulesCore'
end
