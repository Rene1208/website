---
layout: archive
title: "Publications"
description: "Journal articles by Rene Schwaiger on decision-making under risk, sustainability, and metascience."
permalink: /publications/
author_profile: true
---

<div class="intro-panel">Journal articles, most recent first. For preprints and ongoing projects, see <a href="{{ '/working-papers/' | relative_url }}">Working Papers</a>.</div>

{% include base_path %}

{% for post in site.publications reversed %}
  {% unless post.publication_type %}
    {% include archive-single.html %}
  {% endunless %}
{% endfor %}
