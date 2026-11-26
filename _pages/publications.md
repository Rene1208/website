---
layout: archive
title: "Publications"
permalink: /publications/
author_profile: true
---

{% if site.author.googlescholar %}
  <div class="intro-panel">My journal articles, most recent first. See <a href="{{ '/working-papers/' | relative_url }}">Working Papers</a> for preprints and ongoing research.</div>
{% endif %}

{% include base_path %}

{% for post in site.publications reversed %}
  {% unless post.publication_type %}
    {% include archive-single.html %}
  {% endunless %}
{% endfor %}
