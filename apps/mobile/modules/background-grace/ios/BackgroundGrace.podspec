Pod::Spec.new do |s|
  s.name           = 'BackgroundGrace'
  s.version        = '1.0.0'
  s.summary        = 'Short iOS background execution grace period.'
  s.description    = 'Provides a best-effort UIKit background task for finishing pending sync.'
  s.license        = { :type => 'MPL-2.0' }
  s.author         = 'TrianguLair contributors'
  s.homepage       = 'https://github.com/ndx1905-github/TrianguLair'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '6.0'
  s.source         = { :git => 'https://github.com/ndx1905-github/TrianguLair.git', :tag => s.version.to_s }
  s.static_framework = true
  s.source_files   = '**/*.{h,m,mm,swift}'
  s.dependency 'ExpoModulesCore'
end
